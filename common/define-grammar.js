/**
 * @author Josh Vera <vera@github.com>
 * @author Max Brunsfeld <maxbrunsfeld@gmail.com>
 * @author Amaan Qureshi <amaanq12@gmail.com>
 * @author Caleb White <cdwhite3@pm.me>
 * @author Christian Frøystad <christian@xist.no>
 * @license MIT
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

// PHP accepts identifier bytes above 127, so UTF-8 names extend beyond U+00FF.
// https://www.php.net/manual/en/language.variables.basics.php
const NAME_PATTERN = /[_a-zA-Z\u0080-\u{10ffff}][_a-zA-Z0-9\u0080-\u{10ffff}]*/u;

const PREC = {
  COMMA: -1,
  CAST: -1,
  LOGICAL_OR_2: 1,
  LOGICAL_XOR: 2,
  LOGICAL_AND_2: 3,
  PRINT: 4,
  ASSIGNMENT: 5,
  TERNARY: 6,
  NULL_COALESCE: 7,
  LOGICAL_OR_1: 8,
  LOGICAL_AND_1: 9,
  BITWISE_OR: 10,
  BITWISE_XOR: 11,
  BITWISE_AND: 12,
  EQUALITY: 13,
  INEQUALITY: 14,
  PIPE: 15,
  CONCAT: 16,
  SHIFT: 17,
  PLUS: 18,
  TIMES: 19,
  NOT: 20,
  INSTANCEOF: 21,
  NEG: 22,
  EXPONENTIAL: 23,
  INC: 24,
  SCOPE: 25,
  NEW: 26,
  CALL: 27,
  MEMBER: 28,
  DEREF: 29,
};

/**
 * @see https://www.php.net/manual/en/reserved.keywords.php
 */
const BASE_RESERVED_KEYWORDS = [
  'abstract', 'and', 'array', 'as', 'break', 'callable', 'case',
  'catch', 'class', 'clone', 'const', 'continue', 'declare',
  'default', 'do', 'echo', 'else', 'elseif', 'enddeclare',
  'endfor', 'endforeach', 'endif', 'endswitch', 'endwhile', 'extends',
  'final', 'finally', 'fn', 'for', 'foreach', 'function',
  'global', 'goto', 'if', 'implements', 'include', 'include_once',
  'instanceof', 'insteadof', 'interface', 'list', 'match', 'namespace', 'new',
  'or', 'print', 'private', 'protected', 'public', 'readonly',
  'require', 'require_once', 'return', 'static', 'switch', 'throw',
  'trait', 'try', 'unset', 'use', 'var', 'while', 'xor', 'yield from', 'yield',
];

const BASE_RESERVED_KEYWORD_SET = BASE_RESERVED_KEYWORDS.map(keywordToken);

const BOOLEAN_KEYWORDS = ['true', 'false'].map(keywordToken);
const IDENTIFIER_TYPE_KEYWORDS = ['bool', 'float', 'int', 'object', 'string'].map(keywordToken);
const [EMPTY, EVAL, ISSET] = ['empty', 'eval', 'isset'].map(keywordToken);
const EXPRESSION_INTRINSICS = [EMPTY, EVAL, ISSET];
const TRAIT_ALIAS_MODIFIERS = ['abstract', 'final', 'private', 'protected', 'public', 'readonly', 'static'];

/**
 * @see https://www.php.net/manual/en/reserved.other-reserved-words.php
 */
const OTHER_RESERVED_KEYWORD_SET = [
  ...IDENTIFIER_TYPE_KEYWORDS,
  ...['false', 'iterable', 'mixed', 'never', 'null', 'true', 'void'].map(keywordToken),
];

module.exports = function defineGrammar(dialect) {
  if (dialect !== 'php' && dialect !== 'php_only') {
    throw new Error(`Unknown dialect ${dialect}`);
  }

  return grammar({
    name: dialect,
    caseInsensitiveKeywords: true,

    conflicts: $ => [
      [$._array_destructing, $.array_creation_expression],
      [$._array_destructing_element, $.array_element_initializer],
      [$.primary_expression, $._array_destructing_element],

      [$.type, $.union_type, $.intersection_type, $.disjunctive_normal_form_type],
      [$.union_type, $.disjunctive_normal_form_type],
      [$.intersection_type],
      [$._class_const_type, $._class_const_union_type, $._class_const_intersection_type, $._class_const_dnf_type],
      [$._class_const_union_type, $._class_const_dnf_type],
      [$.if_statement],

      [$.namespace_name],
      [$._following_namespace_name],
      [$._class_const_namespace_name],
      [$.heredoc_body],
      [$.parenthesized_expression, $.argument],
    ],

    externals: $ => [
      $._automatic_semicolon,
      $.encapsed_string_chars,
      $.encapsed_string_chars_after_variable,
      $.execution_string_chars,
      $.execution_string_chars_after_variable,
      $.encapsed_string_chars_heredoc,
      $.encapsed_string_chars_after_variable_heredoc,
      $._eof,
      $.heredoc_start,
      $.heredoc_end,
      $.nowdoc_string,
      $._heredoc_line_start,
      $._qualified_name_prefix,
      $._namespace_use_prefix,
      $._namespace_use_separator,
      $._directive_name,
      $._exit_interpolation_identifier,
      $._line_comment_body,
      $._hash_comment_body,
      $._block_comment,
      $._single_quote_context,
      $._php_echo_tag,
      $._short_echo_keyword,
      $._adjacent_php_blocks,
      $._readonly_call_name,
      $._enum_declaration_keyword,
      $._plus_sign,
      $._minus_sign,
      $.php_tag,
      $._expression_open_parenthesis,
      $.cast_type,
      $._void_cast_type,
      $.halt_compiler_statement,
      $.sentinel_error, // Unused token used to indicate error recovery mode
    ],

    extras: $ => [$.comment, /[ \t\n\r]/],

    inline: $ => [
      $._identifier,
      $._unreserved_identifier,
      $._variable,
      $._namespace_use_type,
    ],

    reserved: {
      global: _ => BASE_RESERVED_KEYWORD_SET,
      classes: _ => [
        ...BASE_RESERVED_KEYWORD_SET,
        ...OTHER_RESERVED_KEYWORD_SET,
      ],
      nothing: _ => [],
      trait_alias: _ => TRAIT_ALIAS_MODIFIERS.map(keywordToken),
      operand_keywords: _ => [...BASE_RESERVED_KEYWORD_SET, ...EXPRESSION_INTRINSICS],
    },

    supertypes: $ => [
      $.statement,
      $.expression,
      $.primary_expression,
      $.type,
      $._class_const_type,
      $.literal,
    ],

    word: $ => $.name,

    // Hidden rules such as `_class_header` split a rule between its optional parts. Inlining them repeats the parse states
    // after each optional part for every combination of the parts before it, which enlarges the Wasm.
    rules: {
      program: $ => {
        if (dialect === 'php') {
          return seq(
            optional($.text),
            optional(seq(
              $._php_start,
              repeat($._statement_list_item),
            )),
          );
        }

        return seq(
          optional($._php_start),
          repeat($._statement_list_item),
          optional($.php_end_tag),
        );
      },

      _php_start: $ => choice($.php_tag, alias($._php_echo_tag, $.php_tag)),

      php_end_tag: _ => '?>',

      text_interpolation: $ => seq(
        $.php_end_tag,
        optional($.text),
        choice($._php_start, $._eof),
      ),

      text: _ => repeat1(choice(
        token(prec(-1, /</)),
        token(prec(1, /[#/][^<]*/)),
        token(prec(-1, /[^ \t\n\r<][^<]*/)),
      )),

      statement: $ => choice(
        $.empty_statement,
        $.compound_statement,
        $.named_label_statement,
        $.expression_statement,
        $.void_cast_statement,
        $.if_statement,
        $.switch_statement,
        $.while_statement,
        $.do_statement,
        $.for_statement,
        $.foreach_statement,
        $.goto_statement,
        $.continue_statement,
        $.break_statement,
        $.return_statement,
        $.try_statement,
        $.declare_statement,
        $.echo_statement,
        $.unset_statement,
        $.const_declaration,
        $.function_definition,
        $.class_declaration,
        $.interface_declaration,
        $.trait_declaration,
        $.enum_declaration,
        $.namespace_definition,
        $.namespace_use_declaration,
        $.global_declaration,
        $.function_static_declaration,
        $.halt_compiler_statement,
      ),

      _statement_list_item: $ => dialect === 'php' ? choice($.statement, $.text_interpolation) : $.statement,

      empty_statement: _ => prec(-1, ';'),

      _required_statement: $ => choice($.statement, alias($._closing_semicolon, $.empty_statement)),

      reference_modifier: _ => '&',

      function_static_declaration: $ => seq(
        keyword('static'),
        commaSep1($.static_variable_declaration),
        $._semicolon,
      ),

      static_variable_declaration: $ => seq(
        field('name', $.variable_name),
        optional(seq(
          '=',
          field('value', $.expression),
        )),
      ),

      global_declaration: $ => seq(
        keyword('global'),
        commaSep1($._simple_variable),
        $._semicolon,
      ),

      namespace_definition: $ => seq(
        keyword('namespace'),
        choice(
          seq(field('name', $.namespace_name), $._semicolon),
          seq(
            field('name', optional($.namespace_name)),
            field('body', $.compound_statement),
          ),
        ),
      ),

      namespace_use_declaration: $ => seq(
        keyword('use'),
        choice(
          commaSep1($.namespace_use_clause),
          $._namespace_use_group,
        ),
        $._semicolon,
      ),

      namespace_use_clause: $ => seq(
        field('type', optional($._namespace_use_type)),
        $._namespace_use_name,
      ),

      _namespace_use_name: $ => seq(
        choice($._identifier, alias($._namespace_use_qualified_name, $.qualified_name)),
        optional(seq(keyword('as'), field('alias', $._identifier))),
      ),

      _namespace_use_type: _ => choice(keyword('function'), keyword('const')),

      _namespace_use_qualified_name: $ => seq(
        field('prefix', choice(
          seq('\\', optional(seq(alias($._namespace_use_absolute_namespace_name, $.namespace_name), '\\'))),
          seq(alias($._namespace_use_namespace_name, $.namespace_name), '\\'),
        )),
        $._unreserved_identifier,
      ),

      _namespace_use_namespace_name: $ => seq(
        choice($._identifier, alias($._namespace_use_prefix, $.name)),
        repeat(seq(alias($._namespace_use_separator, '\\'), $._unreserved_identifier)),
      ),

      _namespace_use_absolute_namespace_name: $ => seq(
        $._unreserved_identifier,
        repeat(seq(alias($._namespace_use_separator, '\\'), $._unreserved_identifier)),
      ),

      qualified_name: $ => seq(
        field('prefix', choice(
          '\\',
          seq($.namespace_name, $._qualified_separator),
          seq('\\', alias($._following_namespace_name, $.namespace_name), $._qualified_separator),
        )),
        $._qualified_part,
      ),

      relative_name: $ => seq(
        field('prefix', seq(
          keyword('namespace'),
          $._qualified_separator,
          optional(seq(alias($._following_namespace_name, $.namespace_name), $._qualified_separator)),
        )),
        $._qualified_part,
      ),

      _qualified_separator: _ => alias(token.immediate('\\'), '\\'),

      _qualified_part: $ => alias(token.immediate(NAME_PATTERN), $.name),

      _following_namespace_name: $ => seq(
        $._qualified_part,
        repeat(seq($._qualified_separator, $._qualified_part)),
      ),

      _name: $ => choice(
        alias(keywordToken('static'), $.name),
        alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.name),
        reserved('classes', $.name),
        $.qualified_name,
        $.relative_name,
      ),

      _class_const_qualified_name: $ => seq(
        field('prefix', seq(optional('\\'), optional(alias($._class_const_namespace_name, $.namespace_name)), '\\')),
        $._class_const_namespace_identifier,
      ),

      _class_const_namespace_name: $ => seq(
        $._class_const_namespace_identifier,
        repeat(seq('\\', $._class_const_namespace_identifier)),
      ),

      _class_const_namespace_identifier: $ => choice(
        reserved('nothing', $.name),
        alias($.primitive_type, $.name),
        alias($._static_type, $.name),
        alias(choice(...BASE_RESERVED_KEYWORDS.filter(word => !['array', 'callable', 'namespace', 'static', 'yield from'].includes(word)).map(keywordToken)), $.name),
      ),

      namespace_name: $ => seq(
        choice(
          $._unreserved_identifier,
          alias($._qualified_name_prefix, $.name),
        ),
        repeat(seq($._qualified_separator, $._qualified_part)),
      ),

      _namespace_use_group: $ => seq(
        field('type', optional($._namespace_use_type)),
        choice(
          seq('\\', alias($._namespace_use_absolute_namespace_name, $.namespace_name)),
          alias($._namespace_use_namespace_name, $.namespace_name),
        ),
        '\\',
        field('body', $.namespace_use_group),
      ),

      namespace_use_group: $ => seq('{', commaSep1($.namespace_use_clause), optional(','), '}'),

      trait_declaration: $ => seq(
        optional(field('attributes', $.attribute_list)),
        keyword('trait'),
        field('name', reserved('classes', $.name)),
        field('body', $.declaration_list),
      ),

      interface_declaration: $ => seq(
        optional(field('attributes', $.attribute_list)),
        keyword('interface'),
        field('name', reserved('classes', $.name)),
        optional($.base_clause),
        field('body', $.declaration_list),
      ),

      base_clause: $ => seq(
        keyword('extends'),
        commaSep1($._name),
      ),

      enum_declaration: $ => prec.right(seq(
        optional(field('attributes', $.attribute_list)),
        alias($._enum_declaration_keyword, 'enum'),
        field('name', reserved('classes', $.name)),
        optional(seq(':', alias(choice(keywordToken('string'), keywordToken('int')), $.primitive_type))),
        optional($.class_interface_clause),
        field('body', $.enum_declaration_list),
      )),

      enum_declaration_list: $ => seq('{', repeat($._enum_member_declaration), '}'),

      _enum_member_declaration: $ => choice(
        alias($._class_const_declaration, $.const_declaration),
        $.enum_case,
        $.method_declaration,
        $.use_declaration,
      ),

      enum_case: $ => seq(
        optional(field('attributes', $.attribute_list)),
        keyword('case'),
        field('name', $._unreserved_identifier),
        optional(seq('=', field('value', $.expression))),
        $._semicolon,
      ),

      class_declaration: $ => seq($._class_header, $._class_body),

      _class_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat($._modifier),
        keyword('class'),
        field('name', reserved('classes', $.name)),
      ),

      _class_body: $ => seq(
        optional($.base_clause),
        optional($.class_interface_clause),
        field('body', $.declaration_list),
      ),

      declaration_list: $ => seq('{', repeat($._member_declaration), '}'),

      final_modifier: _ => keyword('final'),
      abstract_modifier: _ => keyword('abstract'),
      readonly_modifier: _ => keyword('readonly'),

      class_interface_clause: $ => seq(
        keyword('implements'),
        commaSep1($._name),
      ),

      _member_declaration: $ => choice(
        alias($._class_const_declaration, $.const_declaration),
        $.property_declaration,
        $.method_declaration,
        $.use_declaration,
      ),

      const_declaration: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat($._modifier),
        keyword('const'),
        optional(field('type', $.type)),
        commaSep1(alias($._const_element, $.const_element)),
        $._semicolon,
      ),

      _class_const_declaration: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat($._modifier),
        $._class_const_rest,
      ),

      _class_const_rest: $ => seq(
        keyword('const'),
        optional(field('type', alias($._class_const_type, $.type))),
        $._class_const_elements,
      ),

      _class_const_elements: $ => seq(
        commaSep1(alias($._class_const_element, $.const_element)),
        $._semicolon,
      ),

      property_declaration: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat1($._modifier),
        optional(field('type', $.type)),
        commaSep1($.property_element),
        choice(
          $._semicolon,
          $.property_hook_list,
        ),
      ),

      _modifier: $ => prec.left(choice(
        $.var_modifier,
        $.visibility_modifier,
        $.static_modifier,
        $.final_modifier,
        $.abstract_modifier,
        $.readonly_modifier,
      )),

      property_element: $ => seq(
        field('name', $.variable_name),
        optional(seq('=', field('default_value', $.expression))),
      ),

      property_hook_list: $ => seq('{', repeat($.property_hook), '}'),

      property_hook: $ => seq(
        optional(field('attributes', $.attribute_list)),
        optional(field('final', $.final_modifier)),
        optional(field('reference_modifier', $.reference_modifier)),
        $._property_hook_rest,
      ),

      _property_hook_rest: $ => seq(
        $._identifier,
        optional(field('parameters', $.formal_parameters)),
        $._property_hook_body,
      ),

      _property_hook_body: $ => choice(
        seq('=>', field('body', $.expression), $._semicolon),
        field('body', $.compound_statement),
        $._semicolon,
      ),

      method_declaration: $ => seq(
        $._method_header,
        $._signature,
        choice(
          field('body', $.compound_statement),
          $._semicolon,
        ),
      ),

      _method_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat($._modifier),
        keyword('function'),
        optional(alias('&', $.reference_modifier)),
        field('name', $._unreserved_identifier),
      ),

      _signature: $ => seq(field('parameters', $.formal_parameters), optional($._return_type)),

      var_modifier: _ => keywordToken('var'),
      static_modifier: _ => keyword('static'),

      use_declaration: $ => seq(
        keyword('use'),
        commaSep1($._name),
        choice($.use_list, $._semicolon),
      ),

      use_list: $ => seq(
        '{',
        repeat(seq(
          choice(
            $.use_instead_of_clause,
            $.use_as_clause,
          ),
          $._semicolon,
        )),
        '}',
      ),

      use_instead_of_clause: $ => seq(
        $.class_constant_access_expression,
        keyword('insteadof'),
        commaSep1($._name),
      ),

      use_as_clause: $ => seq(
        choice($.class_constant_access_expression, $._unreserved_identifier),
        keyword('as'),
        choice(
          field('alias', reserved('trait_alias', $.name)),
          seq(
            field('modifier', choice(
              $.final_modifier,
              alias(choice(keywordToken('private'), keywordToken('protected'), keywordToken('public')), $.visibility_modifier),
            )),
            optional(field('alias', $._unreserved_identifier)),
          ),
        ),
      ),

      visibility_modifier: $ => seq(
        choice(
          keyword('public'),
          keyword('protected'),
          keyword('private'),
        ),
        optional(seq(
          token.immediate('('),
          choice(
            alias($.name, $.operation),
            alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.operation),
          ),
          token.immediate(')'),
        )),
      ),

      function_definition: $ => seq(
        $._function_header,
        $._signature,
        field('body', $.compound_statement),
      ),

      _function_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        keyword('function'),
        optional($.reference_modifier),
        field('name', choice($._identifier, alias(keywordToken('readonly'), $.name))),
      ),

      anonymous_function_use_clause: $ => seq(
        keyword('use'),
        '(',
        commaSep1(choice($.by_ref, $.variable_name)),
        optional(','),
        ')',
      ),

      anonymous_function: $ => seq($._anonymous_function_header, $._anonymous_function_rest),

      _anonymous_function_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        optional(field('static_modifier', $.static_modifier)),
        keyword('function'),
        optional(field('reference_modifier', $.reference_modifier)),
      ),

      _anonymous_function_rest: $ => seq(
        field('parameters', $.formal_parameters),
        optional($.anonymous_function_use_clause),
        optional($._return_type),
        field('body', $.compound_statement),
      ),

      arrow_function: $ => seq(
        $._arrow_function_header,
        $._signature,
        '=>',
        field('body', $.expression),
      ),

      _arrow_function_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        optional(field('static_modifier', $.static_modifier)),
        keyword('fn'),
        optional(field('reference_modifier', $.reference_modifier)),
      ),

      formal_parameters: $ => seq(
        '(',
        commaSep(choice(
          $.simple_parameter,
          $.variadic_parameter,
          $.property_promotion_parameter,
        )),
        optional(','),
        ')',
      ),

      property_promotion_parameter: $ => seq(
        optional(field('attributes', $.attribute_list)),
        choice(
          seq(
            repeat1(choice(
              field('visibility', $.visibility_modifier),
              field('readonly', $.readonly_modifier),
              field('final', $.final_modifier),
            )),
            optional(field('type', $.type)),
            field('name', choice($.by_ref, $.variable_name)),
            optional(seq('=', field('default_value', $.expression))),
            optional($.property_hook_list),
          ),
          seq($._simple_parameter, $.property_hook_list),
        ),
      ),

      simple_parameter: $ => seq(
        optional(field('attributes', $.attribute_list)),
        $._simple_parameter,
      ),

      _simple_parameter: $ => seq(
        field('type', optional($.type)),
        optional(field('reference_modifier', $.reference_modifier)),
        $._parameter_name,
      ),

      _parameter_name: $ => seq(
        field('name', $.variable_name),
        optional(seq('=', field('default_value', $.expression))),
      ),

      variadic_parameter: $ => seq(
        optional(field('attributes', $.attribute_list)),
        field('type', optional($.type)),
        optional(field('reference_modifier', $.reference_modifier)),
        '...',
        field('name', $.variable_name),
      ),

      type: $ => choice(
        $._types,
        $.union_type,
        $.intersection_type,
        $.disjunctive_normal_form_type,
      ),

      _types: $ => choice(
        $.optional_type,
        $.named_type,
        $.primitive_type,
      ),

      _static_type: _ => prec(-1, keywordToken('static')),

      _class_const_type: $ => choice(
        $._class_const_types,
        alias($._class_const_union_type, $.union_type),
        alias($._class_const_intersection_type, $.intersection_type),
        alias($._class_const_dnf_type, $.disjunctive_normal_form_type),
      ),

      _class_const_types: $ => choice(
        alias($._class_const_named_type, $.named_type),
        alias($._class_const_optional_type, $.optional_type),
        $.primitive_type,
      ),

      _class_const_named_type: $ => choice(
        alias($._static_type, $.name),
        reserved('classes', $.name),
        alias($._class_const_qualified_name, $.qualified_name),
        $.relative_name,
      ),

      _class_const_optional_type: $ => seq('?', choice(
        alias($._class_const_named_type, $.named_type),
        $.primitive_type,
      )),

      _class_const_union_type: $ => pipeSep1($._class_const_types),
      _class_const_intersection_type: $ => ampSep1($._class_const_types),
      _class_const_dnf_type: $ => prec.dynamic(-1, pipeSep1(choice(
        seq('(', alias($._class_const_intersection_type, $.intersection_type), ')'),
        $._class_const_types,
      ))),

      named_type: $ => choice(
        reserved('classes', $.name),
        $.qualified_name,
        $.relative_name,
      ),

      optional_type: $ => seq(
        '?',
        choice(
          $.named_type,
          $.primitive_type,
        ),
      ),

      bottom_type: _ => keywordToken('never'),

      union_type: $ => pipeSep1($._types),

      intersection_type: $ => ampSep1($._types),

      disjunctive_normal_form_type: $ => prec.dynamic(-1, pipeSep1(choice(
        seq('(', $.intersection_type, ')'),
        $._types,
      ))),

      primitive_type: _ => choice(
        ...IDENTIFIER_TYPE_KEYWORDS,
        keywordToken('array'),
        keywordToken('callable'), // not legal in property types
        keywordToken('false'),
        keywordToken('iterable'),
        keywordToken('mixed'),
        keywordToken('null'),
        keywordToken('true'),
        keywordToken('void'),
      ),

      _return_type: $ => seq(':', field('return_type', choice($.type, $.bottom_type))),

      _const_element: $ => seq(
        choice(
          $._identifier,
          alias(choice(...['iterable', 'mixed', 'void'].map(keywordToken)), $.name),
        ),
        '=',
        $.expression,
      ),
      _class_const_element: $ => seq(
        choice(
          reserved('nothing', $.name),
          alias($.primitive_type, $.name),
          alias($._static_type, $.name),
          alias(choice(...BASE_RESERVED_KEYWORDS.filter(word => !['array', 'callable', 'static', 'yield from'].includes(word)).map(keywordToken)), $.name),
        ),
        '=',
        $.expression,
      ),

      echo_statement: $ => seq(choice(keyword('echo'), $._short_echo_keyword), $._expressions, $._semicolon),

      exit_expression: _ => choice(keyword('exit'), keyword('die')),

      unset_statement: $ => seq(
        keyword('unset'),
        '(',
        commaSep1($._variable),
        optional(','),
        ')',
        $._semicolon,
      ),

      declare_statement: $ => seq(
        keyword('declare'),
        '(',
        commaSep1($.declare_directive),
        ')',
        choice(
          $.statement,
          $._semicolon,
          seq(
            ':',
            repeat($._statement_list_item),
            keyword('enddeclare'),
            $._semicolon,
          ),
        ),
      ),

      declare_directive: $ => seq(
        field('name', alias($._directive_name, $.name)),
        '=',
        field('value', $.expression),
      ),

      literal: $ => choice(
        $.integer,
        $.float,
        $._string,
        $.boolean,
        $.null,
      ),

      float: _ => token(choice(
        /\d+(_\d+)*[eE][+-]?\d+(_\d+)*/,
        /\d+(_\d+)*\.(\d+(_\d+)*)?([eE][+-]?\d+(_\d+)*)?/,
        /\.\d+(_\d+)*([eE][+-]?\d+(_\d+)*)?/,
      )),

      try_statement: $ => seq(
        keyword('try'),
        field('body', $.compound_statement),
        repeat1(choice($.catch_clause, $.finally_clause)),
      ),

      catch_clause: $ => seq(
        keyword('catch'),
        '(',
        field('type', $.type_list),
        optional(field('name', $.variable_name)),
        ')',
        field('body', $.compound_statement),
      ),

      type_list: $ => pipeSep1(choice(
        $.named_type,
        alias($._catch_type_keyword, $.named_type),
      )),

      _catch_type_keyword: $ => alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.name),

      finally_clause: $ => seq(
        keyword('finally'),
        field('body', $.compound_statement),
      ),

      goto_statement: $ => seq(
        keyword('goto'), $._identifier, $._semicolon,
      ),

      continue_statement: $ => seq(
        keyword('continue'), optional($.expression), $._semicolon,
      ),

      break_statement: $ => seq(
        keyword('break'), optional($.expression), $._semicolon,
      ),

      integer: _ => {
        const decimal = /[1-9]\d*(_\d+)*/;
        const octal = /0[oO]?[0-7]*(_[0-7]+)*/;
        const hex = /0[xX][0-9a-fA-F]+(_[0-9a-fA-F]+)*/;
        const binary = /0[bB][01]+(_[01]+)*/;
        return token(choice(
          decimal,
          octal,
          hex,
          binary,
        ));
      },

      return_statement: $ => seq(
        keyword('return'), optional($.expression), $._semicolon,
      ),

      throw_expression: $ => seq(
        keyword('throw'),
        $.expression,
      ),

      while_statement: $ => seq(
        keyword('while'),
        field('condition', $.parenthesized_expression),
        choice(
          field('body', $._required_statement),
          seq(
            field('body', $.colon_block),
            keyword('endwhile'),
            $._semicolon,
          ),
        ),
      ),

      do_statement: $ => seq(
        keyword('do'),
        field('body', $._required_statement),
        keyword('while'),
        field('condition', $.parenthesized_expression),
        $._semicolon,
      ),

      for_statement: $ => seq(
        keyword('for'),
        $._for_header,
        choice(
          $._semicolon,
          field('body', $.statement),
          seq(
            ':',
            field('body', repeat($._statement_list_item)),
            keyword('endfor'),
            $._semicolon,
          ),
        ),
      ),

      _for_header: $ => seq(
        '(',
        field('initialize', optional($._for_expressions)),
        ';',
        field('condition', optional($._for_expressions)),
        ';',
        field('update', optional($._for_expressions)),
        ')',
      ),

      _for_expressions: $ => choice($._for_expression, alias($._for_sequence, $.sequence_expression)),

      _for_expression: $ => choice($.expression, $.void_cast),

      _for_sequence: $ => prec(PREC.COMMA, seq($._for_expression, ',', $._for_expressions)),

      _expressions: $ => choice(
        $.expression,
        $.sequence_expression,
      ),

      sequence_expression: $ => prec(PREC.COMMA, seq(
        $.expression, ',', choice($.sequence_expression, $.expression)),
      ),

      foreach_statement: $ => seq(
        keyword('foreach'),
        '(',
        $.expression,
        keyword('as'),
        choice(
          alias($.foreach_pair, $.pair),
          $._foreach_value,
        ),
        ')',
        choice(
          $._semicolon,
          field('body', $.statement),
          seq(
            field('body', $.colon_block),
            keyword('endforeach'),
            $._semicolon,
          ),
        ),
      ),

      foreach_pair: $ => seq($.expression, '=>', $._foreach_value),

      _foreach_value: $ => choice(
        $.by_ref,
        $.expression,
        $.list_literal,
      ),

      if_statement: $ => seq(
        keyword('if'),
        field('condition', $.parenthesized_expression),
        choice(
          seq(
            field('body', $._required_statement),
            repeat(field('alternative', $.else_if_clause)),
            optional(field('alternative', $.else_clause)),
          ),
          seq(
            field('body', $.colon_block),
            repeat(field('alternative', alias($.else_if_clause_2, $.else_if_clause))),
            $._if_end,
          ),
        ),
      ),

      _if_end: $ => seq(
        optional(field('alternative', alias($.else_clause_2, $.else_clause))),
        keyword('endif'),
        $._semicolon,
      ),

      colon_block: $ => seq(
        ':',
        repeat($._statement_list_item),
      ),

      else_if_clause: $ => seq(
        keyword('elseif'),
        field('condition', $.parenthesized_expression),
        field('body', $._required_statement),
      ),

      else_clause: $ => seq(
        keyword('else'),
        field('body', $._required_statement),
      ),

      else_if_clause_2: $ => seq(
        keyword('elseif'),
        field('condition', $.parenthesized_expression),
        field('body', $.colon_block),
      ),

      else_clause_2: $ => seq(
        keyword('else'),
        field('body', $.colon_block),
      ),

      match_expression: $ => seq(
        keyword('match'),
        field('condition', $.parenthesized_expression),
        field('body', $.match_block),
      ),

      match_block: $ => prec.left(
        seq(
          '{',
          optional(
            seq(
              commaSep1(choice($.match_conditional_expression, $.match_default_expression)),
              optional(','),
            ),
          ),
          '}',
        ),
      ),

      match_condition_list: $ => seq(commaSep1($.expression), optional(',')),

      match_conditional_expression: $ => seq(
        field('conditional_expressions', $.match_condition_list),
        '=>',
        field('return_expression', $.expression),
      ),

      match_default_expression: $ => seq(
        keyword('default'),
        optional(','),
        '=>',
        field('return_expression', $.expression),
      ),

      switch_statement: $ => seq(
        keyword('switch'),
        field('condition', $.parenthesized_expression),
        field('body', $.switch_block),
      ),

      switch_block: $ => choice(
        seq(
          '{',
          optional($._semicolon),
          repeat(choice($.case_statement, $.default_statement)),
          '}',
        ),
        seq(
          ':',
          optional($._semicolon),
          repeat(choice($.case_statement, $.default_statement)),
          keyword('endswitch'),
          $._semicolon,
        ),
      ),

      case_statement: $ => seq(
        keyword('case'),
        field('value', $.expression),
        choice(':', $._semicolon),
        repeat($._statement_list_item),
      ),

      default_statement: $ => seq(
        keyword('default'),
        choice(':', $._semicolon),
        repeat($._statement_list_item),
      ),

      compound_statement: $ => seq('{', repeat($._statement_list_item), '}'),

      named_label_statement: $ => seq($._identifier, ':'),

      expression_statement: $ => seq($.expression, $._semicolon),

      void_cast_statement: $ => seq($.void_cast, $._semicolon),

      void_cast: $ => seq($._void_cast_type, field('value', $.expression)),

      expression: $ => choice(
        $.conditional_expression,
        $.match_expression,
        $._assignment_expression,
        $.yield_expression,
        $._unary_expression,
        $.error_suppression_expression,
        $.binary_expression,
        $.include_expression,
        $.include_once_expression,
        $.require_expression,
        $.require_once_expression,
      ),

      _assignment_expression: $ => choice(
        $.assignment_expression,
        $.augmented_assignment_expression,
        $.reference_assignment_expression,
      ),

      _unary_expression: $ => choice(
        $.clone_expression,
        $.primary_expression,
        $.unary_op_expression,
        $.cast_expression,
      ),

      unary_op_expression: $ => choice(
        prec.left(PREC.NOT, seq(
          field('operator', '!'),
          field('argument', $.expression),
        )),
        prec.left(PREC.NEG, seq(
          field('operator', choice(alias($._plus_sign, '+'), alias($._minus_sign, '-'), '~')),
          field('argument', $.expression),
        )),
      ),

      error_suppression_expression: $ => prec(PREC.NEG, seq('@', $.expression)),

      clone_expression: $ => prec(PREC.NEW, seq(
        keyword('clone'),
        choice($.expression, field('arguments', $.arguments)),
      )),

      primary_expression: $ => choice(
        $._variable,
        $.literal,
        $.class_constant_access_expression,
        $.qualified_name,
        $.relative_name,
        reserved('operand_keywords', $.name),
        alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.name),
        $.array_creation_expression,
        $.print_intrinsic,
        alias($._single_operand_intrinsic, $.function_call_expression),
        alias($._isset_call, $.function_call_expression),
        $.exit_expression,
        alias($._exit_call, $.function_call_expression),
        $.anonymous_function,
        $.arrow_function,
        $.object_creation_expression,
        $.update_expression,
        $.shell_command_expression,
        $.parenthesized_expression,
        $.throw_expression,
      ),

      parenthesized_expression: $ => seq(alias($._expression_open_parenthesis, '('), $.expression, ')'),

      class_constant_access_expression: $ => seq(
        $._scope_resolution_qualifier,
        '::',
        choice(
          $._unreserved_identifier,
          seq('{', field('name_expression', $.expression), '}'),
        ),
      ),

      print_intrinsic: $ => prec.right(PREC.PRINT, seq(
        keyword('print'), $.expression,
      )),

      object_creation_expression: $ => choice(
        $._new_dereferencable_expression,
        $._new_non_dereferencable_expression,
      ),

      _new_non_dereferencable_expression: $ => prec.right(PREC.NEW, seq(
        keyword('new'),
        $._class_name_reference,
      )),

      _new_dereferencable_expression: $ => prec.right(PREC.NEW, seq(
        keyword('new'),
        choice(
          seq($._class_name_reference, $.arguments),
          $.anonymous_class,
        ),
      )),

      _class_name_reference: $ => choice(
        $._name,
        $._new_variable,
        $.parenthesized_expression,
      ),

      anonymous_class: $ => seq($._anonymous_class_header, $._class_body),

      _anonymous_class_header: $ => seq(
        optional(field('attributes', $.attribute_list)),
        repeat($._modifier),
        keyword('class'),
        optional($.arguments),
      ),

      update_expression: $ => {
        const argument = field('argument', $._variable);
        const operator = field('operator', choice('--', '++'));
        return prec.left(PREC.INC, choice(
          seq(operator, argument),
          seq(argument, operator),
        ));
      },

      cast_expression: $ => prec(PREC.CAST, seq(
        field('type', $.cast_type),
        field('value', choice(
          $._assignment_expression,
          $._unary_expression,
          alias($._cast_exponential_expression, $.binary_expression),
          $.match_expression,
          $.yield_expression,
          $.include_expression,
          $.include_once_expression,
          $.require_expression,
          $.require_once_expression,
          $.error_suppression_expression,
        )),
      )),

      _cast_exponential_expression: $ => prec.right(PREC.EXPONENTIAL, seq(
        field('left', choice($._unary_expression, $.match_expression, $.reference_assignment_expression)),
        field('operator', '**'),
        field('right', $.expression),
      )),

      assignment_expression: $ => prec.right(PREC.ASSIGNMENT, seq(
        field('left', choice(
          $._variable,
          $.list_literal,
        )),
        '=',
        field('right', $.expression),
      )),

      reference_assignment_expression: $ => prec.right(PREC.ASSIGNMENT, seq(
        field('left', $._variable),
        '=',
        '&',
        field('right', $._variable),
      )),

      conditional_expression: $ => prec.left(PREC.TERNARY, seq( // TODO: Ternay is non-assossiative after PHP 8
        field('condition', $.expression),
        '?',
        field('body', optional($.expression)),
        ':',
        field('alternative', $.expression),
      )),

      augmented_assignment_expression: $ => prec.right(PREC.ASSIGNMENT, seq(
        field('left', $._variable),
        field('operator', choice(
          '**=',
          '*=',
          '/=',
          '%=',
          '+=',
          '-=',
          '.=',
          '<<=',
          '>>=',
          '&=',
          '^=',
          '|=',
          '??=',
        )),
        field('right', $.expression),
      )),

      _variable: $ => choice(
        $._new_variable,
        $._callable_variable,
        $.scoped_property_access_expression,
        $.member_access_expression,
        $.nullsafe_member_access_expression,
      ),

      _variable_member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $._new_variable),
        '->',
        $._member_name,
      )),

      member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $._dereferencable_expression),
        '->',
        $._member_name,
      )),

      _variable_nullsafe_member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $._new_variable),
        '?->',
        $._member_name,
      )),

      nullsafe_member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $._dereferencable_expression),
        '?->',
        $._member_name,
      )),

      _variable_scoped_property_access_expression: $ => prec(PREC.MEMBER, seq(
        field('scope', choice($._name, $._new_variable)),
        '::',
        field('name', $._simple_variable),
      )),

      scoped_property_access_expression: $ => prec(PREC.MEMBER, seq(
        field('scope', $._scope_resolution_qualifier),
        '::',
        field('name', $._simple_variable),
      )),

      list_literal: $ => choice($._list_destructing, $._array_destructing),

      _list_destructing: $ => seq(
        keyword('list'),
        '(',
        commaSep1(optional(
          choice(
            alias($._list_destructing, $.list_literal),
            $._variable,
            $.by_ref,
            seq(
              $.expression,
              '=>',
              choice(
                alias($._list_destructing, $.list_literal),
                $._variable,
                $.by_ref,
              ),
            ),
          ),
        )),
        ')',
      ),

      _array_destructing: $ => seq(
        '[',
        commaSep1(optional($._array_destructing_element)),
        ']',
      ),

      _array_destructing_element: $ => choice(
        choice(
          alias($._array_destructing, $.list_literal),
          $._variable,
          $.by_ref,
        ),
        seq(
          $.expression,
          '=>',
          choice(
            alias($._array_destructing, $.list_literal),
            $._variable,
            $.by_ref,
          ),
        ),
      ),

      _exit_call: $ => prec(PREC.CALL, seq(
        field('function', alias(choice(keywordToken('exit'), keywordToken('die')), $.name)),
        field('arguments', $.arguments),
      )),

      _single_operand_intrinsic: $ => prec(PREC.CALL, seq(
        field('function', alias(choice(EMPTY, EVAL), $.name)),
        field('arguments', alias($._single_intrinsic_argument, $.arguments)),
      )),

      _isset_call: $ => prec(PREC.CALL, seq(
        field('function', alias(ISSET, $.name)),
        field('arguments', alias($._isset_arguments, $.arguments)),
      )),

      _single_intrinsic_argument: $ => seq(
        alias($._expression_open_parenthesis, '('), alias($._intrinsic_argument, $.argument), ')',
      ),

      _isset_arguments: $ => seq(
        alias($._expression_open_parenthesis, '('),
        commaSep1(alias($._intrinsic_argument, $.argument)),
        optional(','),
        ')',
      ),

      _intrinsic_argument: $ => seq($.expression),

      function_call_expression: $ => prec(PREC.CALL, seq(
        field('function', choice(
          reserved('operand_keywords', $.name),
          alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.name),
          $.qualified_name,
          $.relative_name,
          alias($._readonly_call_name, $.name),
          $._callable_expression,
        )),
        field('arguments', $.arguments),
      )),

      _callable_expression: $ => choice(
        $._callable_variable,
        $.parenthesized_expression,
        $._dereferencable_scalar,
        alias($._new_dereferencable_expression, $.object_creation_expression),
      ),

      scoped_call_expression: $ => prec(PREC.CALL, seq(
        field('scope', $._scope_resolution_qualifier),
        '::',
        $._member_name,
        field('arguments', $.arguments),
      )),

      _scope_resolution_qualifier: $ => choice(
        $.relative_scope,
        $._name,
        $._dereferencable_expression,
      ),

      relative_scope: _ => prec(PREC.SCOPE, choice(
        keyword('self'),
        keyword('parent'),
        keyword('static'),
      )),

      variadic_placeholder: _ => '...',

      argument_placeholder: _ => '?',

      arguments: $ => seq(
        alias($._expression_open_parenthesis, '('),
        optional(choice(
          $.variadic_placeholder,
          seq(commaSep1($.argument), optional(choice(',', seq(',', $.variadic_placeholder, optional(','))))),
        )),
        ')',
      ),

      argument: $ => seq(
        optional($._argument_name),
        optional(field('reference_modifier', $.reference_modifier)),
        choice(
          alias($.relative_scope, $.name),
          $.variadic_unpacking,
          $.expression,
          $.argument_placeholder,
        ),
      ),

      _argument_name: $ => seq(
        field('name', alias(
          choice(
            $._unreserved_identifier,
            ...BASE_RESERVED_KEYWORDS.filter(word => word !== 'yield from').map(keywordToken),
            ...EXPRESSION_INTRINSICS,
            keywordToken('null'),
            keywordToken('parent'),
            keywordToken('self'),
            ...BOOLEAN_KEYWORDS,
          ),
          $.name,
        )),
        ':',
      ),

      member_call_expression: $ => prec(PREC.CALL, seq(
        field('object', $._dereferencable_expression),
        '->',
        $._member_name,
        field('arguments', $.arguments),
      )),

      nullsafe_member_call_expression: $ => prec(PREC.CALL, seq(
        field('object', $._dereferencable_expression),
        '?->',
        $._member_name,
        field('arguments', $.arguments),
      )),

      variadic_unpacking: $ => seq('...', $.expression),

      _member_name: $ => choice(
        field('name', choice($._unreserved_identifier, $._simple_variable)),
        seq('{', field('name', $.expression), '}'),
      ),

      _variable_subscript_expression: $ => seq(
        $._new_variable,
        seq('[', optional($.expression), ']'),
      ),

      _dereferencable_subscript_expression: $ => seq(
        $._dereferencable_expression,
        seq('[', optional($.expression), ']'),
      ),

      _dereferencable_expression: $ => prec(PREC.DEREF, choice(
        $._variable,
        alias($._new_dereferencable_expression, $.object_creation_expression),
        $.class_constant_access_expression,
        $.parenthesized_expression,
        $._dereferencable_scalar,
        $._name,
      )),

      _dereferencable_scalar: $ => prec(PREC.DEREF, choice(
        $.array_creation_expression,
        $._string,
      )),

      array_creation_expression: $ => choice(
        seq(keyword('array'), alias($._expression_open_parenthesis, '('), commaSep($.array_element_initializer), optional(','), ')'),
        seq('[', commaSep($.array_element_initializer), optional(','), ']'),
      ),

      attribute_group: $ => seq(
        '#[',
        commaSep1($.attribute),
        optional(','),
        ']',
      ),

      attribute_list: $ => repeat1($.attribute_group),

      attribute: $ => seq(
        $._name,
        optional(field('parameters', $.arguments)),
      ),

      _complex_string_part: $ => seq('{', $.expression, '}'),

      _simple_string_member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $.variable_name),
        '->',
        field('name', $._unreserved_identifier),
      )),

      _simple_string_nullsafe_member_access_expression: $ => prec(PREC.MEMBER, seq(
        field('object', $.variable_name),
        '?->',
        field('name', $._unreserved_identifier),
      )),

      _simple_string_subscript_unary_expression: $ => prec.left(seq('-', $.integer)),

      _simple_string_array_access_argument: $ => choice(
        $.integer,
        alias($._simple_string_subscript_unary_expression, $.unary_op_expression),
        $._unreserved_identifier,
        $.variable_name,
      ),

      _simple_string_subscript_expression: $ => prec(PREC.DEREF, seq(
        $.variable_name,
        seq('[', $._simple_string_array_access_argument, ']'),
      )),

      _exit_interpolation_name: $ => alias($._exit_interpolation_identifier, $.name),

      _exit_interpolation_subscript: $ => seq($._exit_interpolation_name, '[', $.expression, ']'),

      _exit_interpolation: $ => prec(1, seq('$', '{', choice(
        $._exit_interpolation_name,
        alias($._exit_interpolation_subscript, $.subscript_expression),
      ), '}')),

      _simple_string_part: $ => choice(
        alias($._exit_interpolation, $.dynamic_variable_name),
        alias($._simple_string_member_access_expression, $.member_access_expression),
        alias($._simple_string_nullsafe_member_access_expression, $.nullsafe_member_access_expression),
        $._simple_variable,
        alias($._simple_string_subscript_expression, $.subscript_expression),
      ),

      // Note: remember to also update the is_escapable_sequence method in the
      // external scanner whenever changing these rules
      escape_sequence: _ => token.immediate(seq(
        '\\',
        choice(
          'n',
          'r',
          't',
          'v',
          'e',
          'f',
          '\\',
          /\$/,
          '"',
          '`',
          /[0-7]{1,3}/,
          /x[0-9A-Fa-f]{1,2}/,
          /u\{[0-9A-Fa-f]+\}/,
        ),
      )),

      _interpolated_string_body: $ => repeat1(
        choice(
          $.escape_sequence,
          seq($.variable_name, alias($.encapsed_string_chars_after_variable, $.string_content)),
          alias($.encapsed_string_chars, $.string_content),
          $._simple_string_part,
          $._complex_string_part,
          alias('\\u', $.string_content),
        ),
      ),

      _interpolated_string_body_heredoc: $ => repeat1(
        choice(
          $.escape_sequence,
          seq(
            $.variable_name,
            alias($.encapsed_string_chars_after_variable_heredoc, $.string_content),
          ),
          alias($.encapsed_string_chars_heredoc, $.string_content),
          $._simple_string_part,
          $._complex_string_part,
          alias('\\u', $.string_content),
        ),
      ),

      encapsed_string: $ => prec.right(seq(
        choice(/[bB]"/, '"'),
        optional($._interpolated_string_body),
        '"',
      )),

      string: $ => seq(
        choice(/[bB]'/, '\''),
        repeat(choice(
          alias(token(choice('\\\\', '\\\'')), $.escape_sequence),
          $.string_content,
          $._single_quote_context,
        )),
        '\'',
      ),

      string_content: _ => prec.right(repeat1(token.immediate(prec(1, /\\?[^'\\]+/)))),

      heredoc_body: $ => seq(
        $._heredoc_new_line,
        repeat1(prec.right(seq(
          optional($._heredoc_new_line),
          $._interpolated_string_body_heredoc,
        ))),
      ),

      heredoc: $ => seq(
        token('<<<'),
        optional('"'),
        field('identifier', $.heredoc_start),
        optional(token.immediate('"')),
        $._heredoc_rest,
      ),

      _heredoc_rest: $ => seq(
        optional(seq(field('value', $.heredoc_body), optional($._heredoc_new_line))),
        field('end_tag', $.heredoc_end),
      ),

      _heredoc_new_line: $ => seq($._new_line, $._heredoc_line_start),

      _new_line: _ => /\r?\n|\r/,

      nowdoc_body: $ => seq(
        $._new_line,
        repeat1($.nowdoc_string),
      ),

      nowdoc: $ => seq(
        token('<<<'),
        '\'',
        field('identifier', $.heredoc_start),
        token.immediate('\''),
        choice(
          seq(
            field('value', $.nowdoc_body),
            $._new_line,
          ),
          field('value', optional($.nowdoc_body)),
        ),
        field('end_tag', $.heredoc_end),
      ),

      _interpolated_execution_operator_body: $ => repeat1(
        choice(
          $.escape_sequence,
          seq($.variable_name, alias($.execution_string_chars_after_variable, $.string_content)),
          alias($.execution_string_chars, $.string_content),
          $._simple_string_part,
          $._complex_string_part,
          alias('\\u', $.string_content),
        ),
      ),

      shell_command_expression: $ => seq(
        '`',
        optional($._interpolated_execution_operator_body),
        '`',
      ),

      boolean: _ => choice(...BOOLEAN_KEYWORDS),

      null: _ => keywordToken('null'),

      _string: $ => choice($.encapsed_string, $.string, $.heredoc, $.nowdoc),

      dynamic_variable_name: $ => choice(
        seq('$', $._simple_variable),
        seq('$', '{', $.expression, '}'),
      ),

      _simple_variable: $ => choice($.variable_name, $.dynamic_variable_name),

      _new_variable: $ => prec(1, choice(
        $._simple_variable,
        alias($._variable_subscript_expression, $.subscript_expression),
        alias($._variable_member_access_expression, $.member_access_expression),
        alias($._variable_nullsafe_member_access_expression, $.nullsafe_member_access_expression),
        alias($._variable_scoped_property_access_expression, $.scoped_property_access_expression),
      )),

      _callable_variable: $ => choice(
        $._simple_variable,
        alias($._dereferencable_subscript_expression, $.subscript_expression),
        $.member_call_expression,
        $.nullsafe_member_call_expression,
        $.function_call_expression,
        $.scoped_call_expression,
      ),

      variable_name: $ => seq('$', alias(token.immediate(NAME_PATTERN), $.name)),

      by_ref: $ => seq('&', $._variable),

      yield_expression: $ => prec.right(choice(
        seq(keyword('yield'), optional($.array_element_initializer)),
        seq(keyword('yield from'), $.expression),
      )),

      array_element_initializer: $ => prec.right(choice(
        choice($.by_ref, $.expression),
        seq($.expression, '=>', choice($.by_ref, $.expression)),
        $.variadic_unpacking,
      )),

      binary_expression: $ => choice(
        prec.left(PREC.INSTANCEOF, seq(
          field('left', $.expression),
          field('operator', keyword('instanceof')),
          field('right', $._class_name_reference),
        )),
        prec.right(PREC.NULL_COALESCE, seq(
          field('left', $.expression),
          field('operator', '??'),
          field('right', $.expression),
        )),
        prec.right(PREC.EXPONENTIAL, seq(
          field('left', $.expression),
          field('operator', '**'),
          field('right', $.expression),
        )),
        ...[
          [keyword('and'), PREC.LOGICAL_AND_2],
          [keyword('or'), PREC.LOGICAL_OR_2],
          [keyword('xor'), PREC.LOGICAL_XOR],
          ['||', PREC.LOGICAL_OR_1],
          ['&&', PREC.LOGICAL_AND_1],
          ['|', PREC.BITWISE_OR],
          ['^', PREC.BITWISE_XOR],
          ['&', PREC.BITWISE_AND],
          ['==', PREC.EQUALITY],
          ['!=', PREC.EQUALITY],
          ['<>', PREC.EQUALITY],
          ['===', PREC.EQUALITY],
          ['!==', PREC.EQUALITY],
          ['<', PREC.INEQUALITY],
          ['>', PREC.INEQUALITY],
          ['<=', PREC.INEQUALITY],
          ['>=', PREC.INEQUALITY],
          ['<=>', PREC.EQUALITY],
          ['|>', PREC.PIPE],
          ['.', PREC.CONCAT],
          ['<<', PREC.SHIFT],
          ['>>', PREC.SHIFT],
          [alias($._plus_sign, '+'), PREC.PLUS],
          [alias($._minus_sign, '-'), PREC.PLUS],
          ['*', PREC.TIMES],
          ['/', PREC.TIMES],
          ['%', PREC.TIMES],
          // @ts-ignore
        ].map(([op, p]) => prec.left(p, seq(
          field('left', $.expression),
          // @ts-ignore
          field('operator', op),
          field('right', $.expression),
        ))),
      ),

      include_expression: $ => seq(keyword('include'), $.expression),
      include_once_expression: $ => seq(keyword('include_once'), $.expression),

      require_expression: $ => seq(keyword('require'), $.expression),
      require_once_expression: $ => seq(keyword('require_once'), $.expression),

      _unreserved_identifier: $ => choice(
        reserved('nothing', $.name),
        alias(choice(...IDENTIFIER_TYPE_KEYWORDS, keywordToken('unset'), keywordToken('exit'), keywordToken('die')), $.name),
      ),

      _identifier: $ => choice(
        $.name,
        alias(choice(...IDENTIFIER_TYPE_KEYWORDS), $.name),
      ),

      name: _ => NAME_PATTERN,

      comment: $ => choice(
        seq($._slash_comment_start, $._line_comment_body),
        seq($._hash_comment_start, $._hash_comment_body),
        $._block_comment,
      ),

      _slash_comment_start: _ => /\/\//,

      _hash_comment_start: _ => /#/,

      _semicolon: $ => choice($._closing_semicolon, ';'),

      _closing_semicolon: $ => dialect === 'php'
        ? choice($._automatic_semicolon, $._adjacent_php_blocks)
        : $._automatic_semicolon,
    },
  });
};

/** @param {string} word */
function keyword(word) {
  return alias(keywordToken(word), word);
}

/** @param {string} word */
function keywordToken(word) {
  return word === 'yield from' ? /yield from/i : word.toUpperCase();
}

/**
 * @param {Rule} rule
 *
 * @returns {SeqRule}
 */
function commaSep1(rule) {
  return seq(rule, repeat(seq(',', rule)));
}

/**
 * @param {Rule} rule
 *
 * @returns {ChoiceRule}
 */
function commaSep(rule) {
  return optional(commaSep1(rule));
}

/**
 * @param {Rule} rule
 *
 * @returns {SeqRule}
 */
function pipeSep1(rule) {
  return seq(rule, repeat(seq('|', rule)));
}

/**
 * @param {Rule} rule
 * @returns {SeqRule}
 */
function ampSep1(rule) {
  return seq(rule, repeat(seq(token('&'), rule)));
}
