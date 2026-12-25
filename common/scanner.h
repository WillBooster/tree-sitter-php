// code-gauge-allow-file fileNcss -- Full-parse scanner states share the lexer and immutable heredoc stack.
#include "tree_sitter/array.h"
#include "tree_sitter/parser.h"

#include <string.h>

enum TokenType {
    AUTOMATIC_SEMICOLON,
    ENCAPSED_STRING_CHARS,
    ENCAPSED_STRING_CHARS_AFTER_VARIABLE,
    EXECUTION_STRING_CHARS,
    EXECUTION_STRING_CHARS_AFTER_VARIABLE,
    ENCAPSED_STRING_CHARS_HEREDOC,
    ENCAPSED_STRING_CHARS_AFTER_VARIABLE_HEREDOC,
    EOF_TOKEN,
    HEREDOC_START,
    HEREDOC_END,
    NOWDOC_STRING,
    HEREDOC_FIRST_LINE_BREAK,
    INTERPOLATED_NAME,
    LINE_COMMENT_BODY,
    HASH_COMMENT_BODY,
    BLOCK_COMMENT,
    SINGLE_QUOTE_CONTEXT,
    PHP_ECHO_TAG,
    SHORT_ECHO_KEYWORD,
    ADJACENT_PHP_BLOCKS,
    READONLY_CALL_NAME,
    ENUM_DECLARATION_KEYWORD,
    PLUS_SIGN,
    MINUS_SIGN,
    PHP_TAG,
    EXPRESSION_OPEN_PARENTHESIS,
    CAST_TYPE,
    VOID_CAST_TYPE,
    HALT_COMPILER_STATEMENT,
    QUALIFIED_NAME,
    RELATIVE_NAME,
    ASSIGNMENT_OPERATOR,
    SENTINEL_ERROR, // Unused token used to indicate error recovery mode
};

typedef struct {
    enum TokenType symbol;
    bool after_variable;
    bool heredoc;
    bool execution;
} StringToken;

static const StringToken STRING_TOKENS[] = {
    {ENCAPSED_STRING_CHARS_AFTER_VARIABLE, true, false, false},
    {ENCAPSED_STRING_CHARS, false, false, false},
    {EXECUTION_STRING_CHARS_AFTER_VARIABLE, true, false, true},
    {EXECUTION_STRING_CHARS, false, false, true},
    {ENCAPSED_STRING_CHARS_AFTER_VARIABLE_HEREDOC, true, true, false},
    {ENCAPSED_STRING_CHARS_HEREDOC, false, true, false},
};

typedef Array(int32_t) String;

typedef struct {
    uint32_t parent;
    String word;
} Heredoc;

typedef struct {
    Array(Heredoc) heredocs;
    uint32_t current;
    bool pending_echo;
} Scanner;

typedef enum { NoPrefix, PrefixRejected, PrefixAccepted } PrefixScanResult;

static inline void advance(TSLexer *lexer) { lexer->advance(lexer, false); }

static inline void skip(TSLexer *lexer) { lexer->advance(lexer, true); }

// The runtime destroys the scanner at the end of each full parse. Keep immutable stack records alive until then so
// deserialization can restore any parser branch without copying labels into the fixed-size serialization buffer.
static unsigned serialize(Scanner *scanner, char *buffer) {
    if (scanner->current == 0 && !scanner->pending_echo) {
        return 0;
    }
    uint8_t echo = scanner->pending_echo ? 1u : 0u;
    if (scanner->current < 0x80) {
        buffer[0] = (char)((scanner->current << 1) | echo);
        return 1;
    }
    buffer[0] = (char)echo;
    memcpy(buffer + 1, &scanner->current, sizeof(scanner->current));
    return 1 + sizeof(scanner->current);
}

static void deserialize(Scanner *scanner, const char *buffer, unsigned length) {
    scanner->current = 0;
    scanner->pending_echo = false;
    if (length == 0) {
        return;
    }
    uint8_t packed = (uint8_t)buffer[0];
    scanner->pending_echo = (packed & 1u) != 0;
    if (length == 1) {
        scanner->current = packed >> 1;
    } else {
        assert(length == 1 + sizeof(scanner->current));
        memcpy(&scanner->current, buffer + 1, sizeof(scanner->current));
    }
    assert(scanner->current <= scanner->heredocs.size);
}

static Heredoc *current_heredoc(Scanner *scanner) {
    return array_get(&scanner->heredocs, scanner->current - 1);
}

static inline bool is_php_whitespace(int32_t character) {
    return character == ' ' || character == '\t' || character == '\r' || character == '\n';
}

static inline bool is_horizontal_space(int32_t character) {
    return character == ' ' || character == '\t';
}

static inline bool is_ascii_alpha(int32_t character) {
    return (((uint32_t)character | 32u) - 'a') < 26;
}

static inline bool is_ascii_digit(int32_t character) {
    return ((uint32_t)character - '0') < 10;
}

static inline bool is_ascii_xdigit(int32_t character) {
    return is_ascii_digit(character) || (((uint32_t)character | 32u) - 'a') < 6;
}

static inline int32_t ascii_tolower(int32_t character) {
    return ((uint32_t)character - 'A') < 26 ? character + ('a' - 'A') : character;
}

static inline bool is_valid_name_start(TSLexer *lexer) {
    return is_ascii_alpha(lexer->lookahead) || lexer->lookahead == '_' || lexer->lookahead >= 0x80;
}

static inline bool is_valid_name_char(TSLexer *lexer) {
    return is_ascii_alpha(lexer->lookahead) || is_ascii_digit(lexer->lookahead) || lexer->lookahead == '_' ||
           lexer->lookahead >= 0x80;
}

static inline bool is_escapable_sequence(TSLexer *lexer) {
    // Note: remember to also update the escape_sequence rule in the
    // main grammar whenever changing this method
    int32_t letter = lexer->lookahead;

    if (letter == 'n' || letter == 'r' || letter == 't' || letter == 'v' || letter == 'e' || letter == 'f' ||
        letter == '\\' || letter == '$' || letter == '"') {
        return true;
    }

    if (letter == 'x') {
        advance(lexer);
        return is_ascii_xdigit(lexer->lookahead);
    }

    if (letter == 'u') {
        return true; // We handle the case where this is not really an escape
                     // sequence in grammar.js - this is needed to support the
                     // edge case "\u{$a}" in which case "\u" is to be
                     // interpreted as characters and {$a} as a variable
    }

    return ((uint32_t)letter - '0') < 8;
}

static String scan_heredoc_word(TSLexer *lexer) {
    String result = (String)array_new();

    while (is_valid_name_char(lexer)) {
        array_push(&result, lexer->lookahead);
        advance(lexer);
    }

    return result;
}

static inline bool is_line_break(int32_t character) {
    return character == '\n' || character == '\r';
}

static void advance_line_break(TSLexer *lexer) {
    int32_t character = lexer->lookahead;
    advance(lexer);
    if (character == '\r' && lexer->lookahead == '\n') advance(lexer);
}

// Consumes the start of a line up to where it differs from the closing line of the current heredoc. Returns whether the
// line closes the heredoc, in which case `label` is the start of its label.
static bool scan_closing_line(Scanner *scanner, TSLexer *lexer, TSLexerCheckpoint *label) {
    if (scanner->current == 0) return false;
    while (is_horizontal_space(lexer->lookahead)) advance(lexer);
    lexer->get_checkpoint(lexer, label);
    String word = current_heredoc(scanner)->word;
    for (uint32_t i = 0; i < word.size; i++) {
        if (lexer->lookahead != word.contents[i]) return false;
        advance(lexer);
    }
    return !is_valid_name_char(lexer);
}

static bool close_heredoc(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols, const TSLexerCheckpoint *label) {
    if (!valid_symbols[HEREDOC_END]) return false;
    lexer->mark_start(lexer, label);
    lexer->mark_end(lexer);
    lexer->result_symbol = HEREDOC_END;
    scanner->current = current_heredoc(scanner)->parent;
    return true;
}

static bool scan_nowdoc_string(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    for (bool has_content = false;; has_content = true) {
        lexer->mark_end(lexer);
        if (is_line_break(lexer->lookahead)) {
            TSLexerCheckpoint label;
            advance_line_break(lexer);
            if (scan_closing_line(scanner, lexer, &label)) {
                return has_content || close_heredoc(scanner, lexer, valid_symbols, &label);
            }
        } else if (lexer->lookahead == 0 && lexer->eof(lexer)) {
            return has_content;
        } else {
            advance(lexer);
        }
    }
}

static inline bool is_encapsed_end(int32_t character, bool is_heredoc, bool is_execution_string) {
    if (is_execution_string) {
        return character == '`';
    }
    if (is_heredoc) {
        return is_line_break(character);
    }
    return character == '"';
}

static inline bool is_plain_encapsed_char(int32_t character, bool is_heredoc, bool is_execution_string) {
    return character != 0 && character != '\\' && character != '$' && character != '{' &&
           !is_encapsed_end(character, is_heredoc, is_execution_string);
}

static inline bool starts_encapsed_escape(TSLexer *lexer, bool is_heredoc, bool is_execution_string) {
    // \{ should not be interpreted as an escape sequence, but both should be consumed as normal characters.
    if (lexer->lookahead == '{' || (is_heredoc && lexer->lookahead == '\\')) {
        advance(lexer);
        return false;
    }
    if (is_execution_string && lexer->lookahead == '`') {
        return true;
    }
    return is_escapable_sequence(lexer);
}

static inline bool starts_after_variable_access(TSLexer *lexer, bool *has_content) {
    if (lexer->lookahead != '[' && lexer->lookahead != '-' && lexer->lookahead != '?') {
        return false;
    }
    lexer->mark_end(lexer);
    if (lexer->lookahead == '[') {
        return true;
    }
    if (lexer->lookahead == '?') advance(lexer);
    if (lexer->lookahead == '-') {
        advance(lexer);
        if (lexer->lookahead == '>') {
            advance(lexer);
            if (is_valid_name_start(lexer)) return true;
        }
    }
    *has_content = true;
    return false;
}

static inline bool advance_encapsed_step(TSLexer *lexer, bool is_heredoc, bool is_execution_string) {
    int32_t c = lexer->lookahead;
    if (c == '\\') {
        advance(lexer);
        return !starts_encapsed_escape(lexer, is_heredoc, is_execution_string);
    }
    if (c == '$') {
        advance(lexer);
        return !is_valid_name_start(lexer) && lexer->lookahead != '{';
    }
    if (c == '{') {
        advance(lexer);
        return lexer->lookahead != '$';
    }
    do {
        advance(lexer);
    } while (is_plain_encapsed_char(lexer->lookahead, is_heredoc, is_execution_string));
    return true;
}

// code-gauge-allow functionCognitiveComplexity -- Every branch decides where the same token ends.
static bool scan_encapsed_part_string(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols,
                                      const StringToken *token) {
    bool has_content = false;
    if (token->after_variable && starts_after_variable_access(lexer, &has_content)) {
        return has_content;
    }
    for (;; has_content = true) {
        lexer->mark_end(lexer);
        if (lexer->lookahead == 0 && lexer->eof(lexer)) return token->heredoc && has_content;
        if (!is_encapsed_end(lexer->lookahead, token->heredoc, token->execution)) {
            if (!advance_encapsed_step(lexer, token->heredoc, token->execution)) return has_content;
            continue;
        }
        if (!token->heredoc) return has_content;
        TSLexerCheckpoint label;
        advance_line_break(lexer);
        if (scan_closing_line(scanner, lexer, &label)) {
            return has_content || close_heredoc(scanner, lexer, valid_symbols, &label);
        }
    }
}

static bool scan_eof(TSLexer *lexer) {
    while (is_php_whitespace(lexer->lookahead)) {
        advance(lexer);
    }
    if (lexer->lookahead != 0 || !lexer->eof(lexer)) {
        return false;
    }
    lexer->result_symbol = EOF_TOKEN;
    return true;
}

static bool scan_heredoc_first_line_break(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);

static bool scan_heredoc_start(Scanner *scanner, TSLexer *lexer);

static PrefixScanResult scan_operand_prefix(TSLexer *lexer, const bool *valid_symbols);

static PrefixScanResult scan_expression_name(TSLexer *lexer, const bool *valid_symbols);

static bool scan_halt_compiler_statement(TSLexer *lexer);
static bool scan_operator(TSLexer *lexer, const bool *valid_symbols);

static bool scan_cast_or_parenthesis(TSLexer *lexer, const bool *valid_symbols);

static enum TokenType scan_parenthesized_word(TSLexer *lexer);

static bool is_value_cast_type(const char *word);

static bool scan_php_gap(TSLexer *lexer);

static bool scan_php_gap_comment(TSLexer *lexer);

static bool scan_comment_tail(TSLexer *lexer, enum TokenType type);

static bool scan_line_comment_body(TSLexer *lexer, bool emit);

static bool scan_php_open_tag(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);

static bool scan_php_keyword(TSLexer *lexer);

static bool scan_block_comment(TSLexer *lexer);

static bool scan_close_semicolon(TSLexer *lexer, const bool *valid_symbols);

static bool scan_adjacent_php_blocks(TSLexer *lexer);

static bool scan_namespace_path(TSLexer *lexer, const bool *valid_symbols, enum TokenType symbol);

static bool scan_assignment_operator(TSLexer *lexer, const bool *valid_symbols);

static bool scan_interpolated_name(TSLexer *lexer, const bool *valid_symbols);

static bool scan_code(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols);

// code-gauge-allow functionCognitiveComplexity -- Selects a lexical state before consuming input.
static bool scan(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    if (valid_symbols[SENTINEL_ERROR]) {
        return false;
    }

    lexer->mark_end(lexer);

    if (scanner->pending_echo && valid_symbols[SHORT_ECHO_KEYWORD]) {
        scanner->pending_echo = false;
        lexer->result_symbol = SHORT_ECHO_KEYWORD;
        return true;
    }
    if (valid_symbols[PHP_ECHO_TAG] || valid_symbols[PHP_TAG]) {
        while (is_php_whitespace(lexer->lookahead)) {
            skip(lexer);
        }
        if (lexer->lookahead == '<') {
            return scan_php_open_tag(scanner, lexer, valid_symbols);
        }
    }

    if (valid_symbols[INTERPOLATED_NAME] && is_valid_name_start(lexer)) {
        return scan_interpolated_name(lexer, valid_symbols);
    }

    if (valid_symbols[LINE_COMMENT_BODY] || valid_symbols[HASH_COMMENT_BODY]) {
        return scan_comment_tail(lexer, valid_symbols[HASH_COMMENT_BODY] ? HASH_COMMENT_BODY : LINE_COMMENT_BODY);
    }

    if (valid_symbols[HEREDOC_FIRST_LINE_BREAK]) {
        return scan_heredoc_first_line_break(scanner, lexer, valid_symbols);
    }

    for (size_t i = 0; i < sizeof(STRING_TOKENS) / sizeof(STRING_TOKENS[0]); i++) {
        const StringToken *token = &STRING_TOKENS[i];
        if (valid_symbols[token->symbol]) {
            lexer->result_symbol = token->symbol;
            return scan_encapsed_part_string(scanner, lexer, valid_symbols, token);
        }
    }

    if (valid_symbols[NOWDOC_STRING] || valid_symbols[HEREDOC_END]) {
        lexer->result_symbol = NOWDOC_STRING;
        return scan_nowdoc_string(scanner, lexer, valid_symbols);
    }

    return scan_code(scanner, lexer, valid_symbols);
}

static bool scan_code(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    PrefixScanResult prefix = scan_operand_prefix(lexer, valid_symbols);
    if (prefix != NoPrefix) {
        return prefix == PrefixAccepted;
    }

    if (valid_symbols[EOF_TOKEN]) return scan_eof(lexer);

    while (is_php_whitespace(lexer->lookahead)) advance(lexer);
    if (lexer->lookahead == '/') {
        TSLexerCheckpoint start;
        lexer->get_checkpoint(lexer, &start);
        advance(lexer);
        if (lexer->lookahead == '=') return scan_assignment_operator(lexer, valid_symbols);
        if (lexer->lookahead != '*' || !valid_symbols[BLOCK_COMMENT] || (!PHP_ONLY && valid_symbols[PHP_TAG]) ||
            valid_symbols[SINGLE_QUOTE_CONTEXT]) {
            return false;
        }
        lexer->mark_start(lexer, &start);
        return scan_block_comment(lexer);
    }

    if (valid_symbols[HEREDOC_START]) {
        return scan_heredoc_start(scanner, lexer);
    }

    return scan_close_semicolon(lexer, valid_symbols);
}

static bool scan_block_comment(TSLexer *lexer) {
    advance(lexer);
    lexer->scan_block_comment(lexer, TSCommentStopLF | TSCommentStopCR);
    lexer->mark_end(lexer);
    lexer->result_symbol = BLOCK_COMMENT;
    return true;
}

static bool scan_close_semicolon(TSLexer *lexer, const bool *valid_symbols) {
    if (lexer->lookahead != '?') return false;
    advance(lexer);
    if (lexer->lookahead == '?') {
        advance(lexer);
        return scan_assignment_operator(lexer, valid_symbols);
    }
    if (lexer->lookahead != '>') {
        return false;
    }
    if (valid_symbols[ADJACENT_PHP_BLOCKS] && scan_adjacent_php_blocks(lexer)) {
        lexer->result_symbol = ADJACENT_PHP_BLOCKS;
        return true;
    }
    lexer->result_symbol = AUTOMATIC_SEMICOLON;
    return valid_symbols[AUTOMATIC_SEMICOLON];
}

static bool scan_adjacent_php_blocks(TSLexer *lexer) {
    advance(lexer);
    if (lexer->lookahead == '\r') {
        advance(lexer);
        if (lexer->lookahead == '\n') advance(lexer);
    } else if (lexer->lookahead == '\n') {
        advance(lexer);
    }
    if (lexer->lookahead != '<') return false;
    advance(lexer);
    if (lexer->lookahead != '?') return false;
    advance(lexer);
    if (!scan_php_keyword(lexer)) return false;
    lexer->mark_end(lexer);
    return true;
}

// Recognizes the openers PHP accepts with short_open_tag disabled (its php.ini-development and php.ini-production
// value): `<?=`, and `<?php` followed by whitespace or the end of input. Any other `<?` stays inline text.
static bool scan_php_open_tag(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    advance(lexer);
    if (lexer->lookahead != '?') {
        return false;
    }
    advance(lexer);
    if (lexer->lookahead == '=') {
        if (!valid_symbols[PHP_ECHO_TAG]) {
            return false;
        }
        advance(lexer);
        lexer->mark_end(lexer);
        scanner->pending_echo = true;
        lexer->result_symbol = PHP_ECHO_TAG;
        return true;
    }
    if (!valid_symbols[PHP_TAG] || !scan_php_keyword(lexer)) {
        return false;
    }
    lexer->mark_end(lexer);
    lexer->result_symbol = PHP_TAG;
    return true;
}

// Consumes the `php` of a `<?php` opener, which PHP accepts only before whitespace or the end of input.
static bool scan_php_keyword(TSLexer *lexer) {
    for (const char *letter = "php"; *letter != '\0'; letter++) {
        if (ascii_tolower(lexer->lookahead) != *letter) {
            return false;
        }
        advance(lexer);
    }
    return lexer->eof(lexer) || is_php_whitespace(lexer->lookahead);
}

static bool scan_heredoc_first_line_break(Scanner *scanner, TSLexer *lexer, const bool *valid_symbols) {
    if (!is_line_break(lexer->lookahead)) return false;
    advance_line_break(lexer);
    lexer->mark_end(lexer);
    TSLexerCheckpoint label;
    if (scan_closing_line(scanner, lexer, &label)) return close_heredoc(scanner, lexer, valid_symbols, &label);
    lexer->result_symbol = HEREDOC_FIRST_LINE_BREAK;
    return true;
}

static bool scan_heredoc_start(Scanner *scanner, TSLexer *lexer) {
    lexer->result_symbol = HEREDOC_START;
    Heredoc heredoc = {
        .parent = scanner->current,
    };

    while (is_horizontal_space(lexer->lookahead)) {
        skip(lexer);
    }

    heredoc.word = scan_heredoc_word(lexer);
    if (heredoc.word.size == 0) {
        return false;
    }
    lexer->mark_end(lexer);

    array_push(&scanner->heredocs, heredoc);
    scanner->current = scanner->heredocs.size;
    return true;
}

// code-gauge-allow functionCognitiveComplexity -- Selects the token by its first character.
static PrefixScanResult scan_operand_prefix(TSLexer *lexer, const bool *valid_symbols) {
    bool names = valid_symbols[READONLY_CALL_NAME] || valid_symbols[ENUM_DECLARATION_KEYWORD] ||
                 valid_symbols[HALT_COMPILER_STATEMENT] || valid_symbols[QUALIFIED_NAME];
    bool operators = valid_symbols[PLUS_SIGN] || valid_symbols[MINUS_SIGN] || valid_symbols[ASSIGNMENT_OPERATOR];
    bool parenthesis = valid_symbols[EXPRESSION_OPEN_PARENTHESIS] || valid_symbols[CAST_TYPE] || valid_symbols[VOID_CAST_TYPE];
    if (!names && !operators && !parenthesis) return NoPrefix;
    while (is_php_whitespace(lexer->lookahead)) {
        skip(lexer);
    }
    if (operators && lexer->lookahead > 0 && lexer->lookahead < 0x80 && strchr("+-*%.<>&^|", lexer->lookahead)) {
        return scan_operator(lexer, valid_symbols) ? PrefixAccepted : PrefixRejected;
    }
    if (parenthesis && lexer->lookahead == '(') {
        return scan_cast_or_parenthesis(lexer, valid_symbols) ? PrefixAccepted : PrefixRejected;
    }
    if (names && lexer->lookahead == '\\') {
        return scan_namespace_path(lexer, valid_symbols, QUALIFIED_NAME) ? PrefixAccepted : PrefixRejected;
    }
    return names && is_valid_name_start(lexer) ? scan_expression_name(lexer, valid_symbols) : NoPrefix;
}

// Scans a sign or a compound assignment operator, except `/=` and `??=`, whose first character also starts comments and
// closing tags.
static bool scan_operator(TSLexer *lexer, const bool *valid_symbols) {
    int32_t c = lexer->lookahead;
    advance(lexer);
    bool doubled = lexer->lookahead == c;
    if (doubled && (c == '*' || c == '<' || c == '>')) {
        advance(lexer);
    } else if (c == '<' || c == '>') {
        return false;
    }
    if (lexer->lookahead == '=') return scan_assignment_operator(lexer, valid_symbols);
    enum TokenType sign = c == '+' ? PLUS_SIGN : MINUS_SIGN;
    if ((c != '+' && c != '-') || !valid_symbols[sign] || doubled || (c == '-' && lexer->lookahead == '>')) {
        return false;
    }
    lexer->mark_end(lexer);
    lexer->result_symbol = sign;
    return true;
}

// Expects the `=` that ends a compound assignment operator.
static bool scan_assignment_operator(TSLexer *lexer, const bool *valid_symbols) {
    if (!valid_symbols[ASSIGNMENT_OPERATOR] || lexer->lookahead != '=') return false;
    advance(lexer);
    lexer->mark_end(lexer);
    lexer->result_symbol = ASSIGNMENT_OPERATOR;
    return true;
}

// Scans the parts of a namespaced name from a `\` on. The `\` before the `{` of a grouped import is not a part.
static bool scan_namespace_path(TSLexer *lexer, const bool *valid_symbols, enum TokenType symbol) {
    if (!valid_symbols[symbol]) return false;
    bool found = false;
    while (lexer->lookahead == '\\') {
        advance(lexer);
        if (!is_valid_name_start(lexer)) break;
        while (is_valid_name_char(lexer)) advance(lexer);
        lexer->mark_end(lexer);
        found = true;
    }
    lexer->result_symbol = symbol;
    return found;
}

// PHP lexes (void) as one token even in contexts that cannot consume a void cast.
static bool scan_cast_or_parenthesis(TSLexer *lexer, const bool *valid_symbols) {
    advance(lexer);
    lexer->mark_end(lexer);
    enum TokenType symbol = scan_parenthesized_word(lexer);
    if (symbol == CAST_TYPE && !valid_symbols[CAST_TYPE]) {
        symbol = EXPRESSION_OPEN_PARENTHESIS;
    }
    if (!valid_symbols[symbol]) return false;
    if (symbol != EXPRESSION_OPEN_PARENTHESIS) {
        advance(lexer);
        lexer->mark_end(lexer);
    }
    lexer->result_symbol = symbol;
    return true;
}

static enum TokenType scan_parenthesized_word(TSLexer *lexer) {
    while (is_horizontal_space(lexer->lookahead)) advance(lexer);

    char word[sizeof("boolean")] = {0};
    size_t length = 0;
    while (length < sizeof(word) - 1) {
        int32_t letter = ascii_tolower(lexer->lookahead);
        if (letter < 'a' || letter > 'z') break;
        word[length++] = (char)letter;
        advance(lexer);
    }
    while (is_horizontal_space(lexer->lookahead)) advance(lexer);

    if (lexer->lookahead != ')') return EXPRESSION_OPEN_PARENTHESIS;
    if (strcmp(word, "void") == 0) return VOID_CAST_TYPE;
    return is_value_cast_type(word) ? CAST_TYPE : EXPRESSION_OPEN_PARENTHESIS;
}

static bool is_value_cast_type(const char *word) {
    static const char *const types[] = {
        "array", "binary", "bool", "boolean", "double", "float",
        "int", "integer", "object", "real", "string", "unset",
    };
    for (size_t i = 0; i < sizeof(types) / sizeof(types[0]); i++) {
        if (strcmp(word, types[i]) == 0) return true;
    }
    return false;
}

static const char *match_name_char(const char *suffix, int32_t c) {
    return suffix && *suffix == c ? suffix + 1 : NULL;
}

static inline bool is_name_matched(const char *suffix) { return suffix && !*suffix; }

static bool scan_enum_name(TSLexer *lexer) {
    if (!scan_php_gap(lexer) || !is_valid_name_start(lexer)) return false;
    int32_t c = ascii_tolower(lexer->lookahead);
    const char *excluded = c == 'e' ? "extends" : c == 'i' ? "implements" : NULL;
    while (excluded && *excluded && ascii_tolower(lexer->lookahead) == *excluded) {
        advance(lexer);
        excluded++;
    }
    return !excluded || *excluded;
}

static PrefixScanResult scan_expression_name(TSLexer *lexer, const bool *valid_symbols) {
    const char *readonly_suffix = valid_symbols[READONLY_CALL_NAME] ? "readonly" : NULL;
    const char *enum_suffix = valid_symbols[ENUM_DECLARATION_KEYWORD] ? "enum" : NULL;
    const char *halt_suffix = valid_symbols[HALT_COMPILER_STATEMENT] ? "__halt_compiler" : NULL;
    const char *namespace_suffix = "namespace";
    do {
        int32_t c = ascii_tolower(lexer->lookahead);
        readonly_suffix = match_name_char(readonly_suffix, c);
        enum_suffix = match_name_char(enum_suffix, c);
        halt_suffix = match_name_char(halt_suffix, c);
        namespace_suffix = match_name_char(namespace_suffix, c);
        advance(lexer);
    } while (is_valid_name_char(lexer));
    lexer->mark_end(lexer);
    if (lexer->lookahead == '\\') {
        enum TokenType symbol = is_name_matched(namespace_suffix) ? RELATIVE_NAME : QUALIFIED_NAME;
        return scan_namespace_path(lexer, valid_symbols, symbol) ? PrefixAccepted : PrefixRejected;
    }
    if (is_name_matched(readonly_suffix) && scan_php_gap(lexer) && lexer->lookahead == '(') {
        lexer->result_symbol = READONLY_CALL_NAME;
        return PrefixAccepted;
    }
    if (is_name_matched(enum_suffix) && scan_enum_name(lexer)) {
        lexer->result_symbol = ENUM_DECLARATION_KEYWORD;
        return PrefixAccepted;
    }
    if (is_name_matched(halt_suffix) && scan_halt_compiler_statement(lexer)) {
        lexer->result_symbol = HALT_COMPILER_STATEMENT;
        return PrefixAccepted;
    }
    return PrefixRejected;
}

// PHP ignores everything after `__halt_compiler();`, so the statement extends to the end of the input.
static bool scan_halt_compiler_statement(TSLexer *lexer) {
    if (!scan_php_gap(lexer) || lexer->lookahead != '(') return false;
    advance(lexer);
    if (!scan_php_gap(lexer) || lexer->lookahead != ')') return false;
    advance(lexer);
    if (!scan_php_gap(lexer)) return false;
    if (lexer->lookahead == '?') {
        advance(lexer);
        if (lexer->lookahead != '>') return false;
    } else if (lexer->lookahead != ';') {
        return false;
    }
    while (!lexer->eof(lexer)) {
        advance(lexer);
    }
    lexer->mark_end(lexer);
    return true;
}

static bool scan_php_gap(TSLexer *lexer) {
    for (;;) {
        while (is_php_whitespace(lexer->lookahead)) {
            advance(lexer);
        }
        if (lexer->lookahead != '/' && lexer->lookahead != '#') {
            return true;
        }
        if (!scan_php_gap_comment(lexer)) {
            return false;
        }
    }
}

static bool scan_php_gap_comment(TSLexer *lexer) {
    if (lexer->lookahead == '#') {
        advance(lexer);
        return scan_line_comment_body(lexer, false);
    }
    advance(lexer);
    if (lexer->lookahead == '/') {
        advance(lexer);
        return scan_line_comment_body(lexer, false);
    }
    if (lexer->lookahead != '*') {
        return false;
    }
    advance(lexer);
    return lexer->scan_block_comment(lexer, TSCommentStopLF | TSCommentStopCR) == TSBlockCommentClosed;
}

static bool scan_comment_tail(TSLexer *lexer, enum TokenType type) {
    if (type == HASH_COMMENT_BODY && lexer->lookahead == '[') {
        return false;
    }
    scan_line_comment_body(lexer, true);
    lexer->result_symbol = type;
    return true;
}

static bool scan_line_comment_body(TSLexer *lexer, bool emit) {
    while (!lexer->eof(lexer) && lexer->lookahead != '\r' && lexer->lookahead != '\n') {
        bool question_mark = lexer->lookahead == '?';
        if (emit && question_mark) {
            lexer->mark_end(lexer);
        }
        advance(lexer);
        if (question_mark && lexer->lookahead == '>') {
            return false;
        }
    }
    if (emit) {
        lexer->mark_end(lexer);
    }
    return true;
}

static bool scan_interpolated_name(TSLexer *lexer, const bool *valid_symbols) {
    while (is_valid_name_char(lexer)) {
        advance(lexer);
    }
    if (lexer->lookahead != '}' && lexer->lookahead != '[') {
        return scan_namespace_path(lexer, valid_symbols, QUALIFIED_NAME);
    }
    lexer->mark_end(lexer);
    lexer->result_symbol = INTERPOLATED_NAME;
    return true;
}

static inline void external_scanner_destroy(void *payload) {
    Scanner *scanner = (Scanner *)payload;
    for (size_t i = 0; i < scanner->heredocs.size; i++) {
        array_delete(&scanner->heredocs.contents[i].word);
    }
    array_delete(&scanner->heredocs);
    ts_free(scanner);
}

#define DEFINE_PHP_EXTERNAL_SCANNER(prefix)                                                             \
    void *prefix##_external_scanner_create(void) {                                                      \
        Scanner *scanner = ts_calloc(1, sizeof(Scanner));                                               \
        array_init(&scanner->heredocs);                                                                 \
        return scanner;                                                                                 \
    }                                                                                                   \
    unsigned prefix##_external_scanner_serialize(void *p, char *b) { return serialize((Scanner *)p, b); } \
    void prefix##_external_scanner_deserialize(void *p, const char *b, unsigned n) {                    \
        deserialize((Scanner *)p, b, n);                                                                \
    }                                                                                                   \
    bool prefix##_external_scanner_scan(void *p, TSLexer *l, const bool *s) {                           \
        return scan((Scanner *)p, l, s);                                                               \
    }                                                                                                   \
    void prefix##_external_scanner_destroy(void *p) { external_scanner_destroy(p); }
