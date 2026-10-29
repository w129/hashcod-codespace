package dev.hashcodcodespace.hashcodcommand

// Generated from the web platform's center-empty-state-build/entry.jsx (the 6 core DEFAULT_*_HATCH_CODE
// constants) and hatch-extra-languages-data.js (the 32 extra-language tablets) — same starting code,
// same filenames, same 38 panes as hatch-pane-registry.js documents (6 core + 32 languages).

/** One Hatch pane: id/lang/filename/label/starting code/group (core=6, languages=32). */
data class HatchPaneSpec(val id: String, val lang: String, val label: String, val filename: String, val group: String, val code: String)

private val CORE_TSX_CODE = """
'use client';

import * as React from 'react';

type MyComponentProps = {
  myProps: string;
} & React.ComponentProps<'div'>;

function MyComponent(props: MyComponentProps) {
  return (
    <div {...props}>
      <p>My Component</p>
    </div>
  );
}

export { MyComponent, type MyComponentProps };
""".trimIndent()

private val CORE_JAVASCRIPT_CODE = """
const hatch = {
  name: 'Hashcod Hatch',
  language: 'JavaScript',
};

function openHatch() {
  console.log(`Welcome to ${'$'}{hatch.name}`);
}

openHatch();
""".trimIndent()

private val CORE_JAVA_CODE = """
public class Main {
  public static void main(String[] args) {
    System.out.println("Hello from Hashcod Hatch");
  }
}
""".trimIndent()

private val CORE_HTML_CODE = """
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Hashcod Hatch</title>
  </head>
  <body>
    <main>
      <h1>Hello from Hashcod Hatch</h1>
    </main>
  </body>
</html>
""".trimIndent()

private val CORE_CSS_CODE = """
:root {
  font-family: Inter, system-ui, sans-serif;
  color: #111827;
  background: #ffffff;
}

body {
  margin: 0;
  min-height: 100vh;
}

h1 {
  font-size: 2rem;
  line-height: 1.1;
}
""".trimIndent()

private val CORE_PYTHON_CODE = """
def main():
    message = "Hello from Hashcod Hatch"
    print(message)


if __name__ == "__main__":
    main()

""".trimIndent()

private val EXTRA_RUST_CODE = """
fn main() {
    let name = "world";
    println!("Hello, {}!", name);

    let numbers = vec![1, 2, 3, 4, 5];
    let sum: i32 = numbers.iter().sum();
    println!("Sum: {}", sum);
}
""".trimIndent()

private val EXTRA_GO_CODE = """
package main

import "fmt"

func add(a, b int) int {
    return a + b
}

func main() {
    result := add(2, 3)
    fmt.Printf("2 + 3 = %d\n", result)
}
""".trimIndent()

private val EXTRA_C_CODE = """
#include <stdio.h>

int square(int n) {
    return n * n;
}

int main(void) {
    for (int i = 1; i <= 5; i++) {
        printf("%d squared is %d\n", i, square(i));
    }
    return 0;
}
""".trimIndent()

private val EXTRA_CPP_CODE = """
#include <iostream>
#include <vector>

int main() {
    std::vector<int> nums = {1, 2, 3, 4, 5};
    int total = 0;
    for (int n : nums) {
        total += n;
    }
    std::cout << "Total: " << total << std::endl;
    return 0;
}
""".trimIndent()

private val EXTRA_CSHARP_CODE = """
using System;
using System.Linq;

class Program {
    static void Main() {
        var numbers = new[] { 1, 2, 3, 4, 5 };
        var evens = numbers.Where(n => n % 2 == 0);
        Console.WriteLine(${'$'}"Evens: {string.Join(", ", evens)}");
    }
}
""".trimIndent()

private val EXTRA_COFFEE_CODE = """
square = (x) -> x * x

numbers = [1, 2, 3, 4, 5]
squares = (square n for n in numbers)

console.log "Squares: #{squares.join ', '}"
""".trimIndent()

private val EXTRA_DART_CODE = """
void main() {
  final numbers = [1, 2, 3, 4, 5];
  final sum = numbers.reduce((a, b) => a + b);
  print('Sum: ${'$'}sum');

  for (final n in numbers) {
    print('Square of ${'$'}n is ${'$'}{n * n}');
  }
}
""".trimIndent()

private val EXTRA_DOCKERFILE_CODE = """
FROM node:20-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .
EXPOSE 3000
CMD ["node", "server.js"]
""".trimIndent()

private val EXTRA_ERLANG_CODE = """
-module(hello).
-export([greet/1]).

greet(Name) ->
    io:format("Hello, ~s!~n", [Name]).

start() ->
    greet("world").
""".trimIndent()

private val EXTRA_GRAPHQL_CODE = """
type User {
  id: ID!
  name: String!
  email: String
}

type Query {
  user(id: ID!): User
  users: [User!]!
}
""".trimIndent()

private val EXTRA_HASKELL_CODE = """
module Main where

square :: Int -> Int
square x = x * x

main :: IO ()
main = do
  let numbers = [1, 2, 3, 4, 5]
  print (map square numbers)
""".trimIndent()

private val EXTRA_JSON_CODE = """
{
  "name": "hashcod-codespace",
  "version": "1.0.0",
  "settings": {
    "theme": "dark",
    "autoSave": true,
    "maxFiles": 25
  },
  "tags": ["editor", "workspace"]
}
""".trimIndent()

private val EXTRA_JULIA_CODE = """
function square(x)
    return x^2
end

numbers = [1, 2, 3, 4, 5]
squares = square.(numbers)

println("Squares: ", squares)
""".trimIndent()

private val EXTRA_KOTLIN_CODE = """
fun square(x: Int): Int = x * x

fun main() {
    val numbers = listOf(1, 2, 3, 4, 5)
    val squares = numbers.map { square(it) }
    println("Squares: ${'$'}squares")
}
""".trimIndent()

private val EXTRA_LISP_CODE = """
(defun square (x)
  (* x x))

(defun main ()
  (let ((numbers '(1 2 3 4 5)))
    (format t "Squares: ~a~%" (mapcar #'square numbers))))

(main)
""".trimIndent()

private val EXTRA_LUA_CODE = """
local function square(x)
    return x * x
end

local numbers = {1, 2, 3, 4, 5}
for _, n in ipairs(numbers) do
    print(string.format("Square of %d is %d", n, square(n)))
end
""".trimIndent()

private val EXTRA_MARKDOWN_CODE = """
# Hashcod Codespace

A workspace for code, documents and AI tools.

## Features

- Editable code tablets
- Live preview
- **Fast** and *simple*

```bash
npm install
```
""".trimIndent()

private val EXTRA_MATLAB_CODE = """
function result = square(x)
    result = x .^ 2;
end

numbers = [1, 2, 3, 4, 5];
squares = square(numbers);
disp(['Squares: ', num2str(squares)]);
""".trimIndent()

private val EXTRA_PASCAL_CODE = """
program Main;

function Square(x: Integer): Integer;
begin
  Square := x * x;
end;

var
  i: Integer;
begin
  for i := 1 to 5 do
    WriteLn('Square of ', i, ' is ', Square(i));
end.
""".trimIndent()

private val EXTRA_PERL_CODE = """
use strict;
use warnings;

my @numbers = (1, 2, 3, 4, 5);
my @squares = map { ${'$'}_ * ${'$'}_ } @numbers;

print "Squares: @squares\n";
""".trimIndent()

private val EXTRA_PHP_CODE = """
<?php

function square(int ${'$'}x): int {
    return ${'$'}x * ${'$'}x;
}

${'$'}numbers = [1, 2, 3, 4, 5];
${'$'}squares = array_map('square', ${'$'}numbers);

echo "Squares: " . implode(', ', ${'$'}squares) . "\n";
""".trimIndent()

private val EXTRA_POWERSHELL_CODE = """
function Square(${'$'}x) {
    return ${'$'}x * ${'$'}x
}

${'$'}numbers = 1..5
${'$'}squares = ${'$'}numbers | ForEach-Object { Square ${'$'}_ }

Write-Output "Squares: ${'$'}(${'$'}squares -join ', ')"
""".trimIndent()

private val EXTRA_R_CODE = """
square <- function(x) {
  x^2
}

numbers <- c(1, 2, 3, 4, 5)
squares <- sapply(numbers, square)

cat("Squares:", squares, "\n")
""".trimIndent()

private val EXTRA_RUBY_CODE = """
def square(x)
  x * x
end

numbers = [1, 2, 3, 4, 5]
squares = numbers.map { |n| square(n) }

puts "Squares: #{squares.join(', ')}"
""".trimIndent()

private val EXTRA_SCALA_CODE = """
object Main {
  def square(x: Int): Int = x * x

  def main(args: Array[String]): Unit = {
    val numbers = List(1, 2, 3, 4, 5)
    val squares = numbers.map(square)
    println(s"Squares: ${'$'}squares")
  }
}
""".trimIndent()

private val EXTRA_SHELLSCRIPT_CODE = """
#!/bin/bash
set -euo pipefail

echo "Building project..."
npm run build

echo "Deploying to production..."
rsync -avz dist/ user@server:/var/www/app

echo "Deploy complete."
""".trimIndent()

private val EXTRA_SOLIDITY_CODE = """
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Counter {
    uint256 public count;

    function increment() public {
        count += 1;
    }

    function reset() public {
        count = 0;
    }
}
""".trimIndent()

private val EXTRA_SQL_CODE = """
SELECT users.name, COUNT(orders.id) AS order_count
FROM users
LEFT JOIN orders ON orders.user_id = users.id
WHERE users.active = TRUE
GROUP BY users.name
ORDER BY order_count DESC
LIMIT 10;
""".trimIndent()

private val EXTRA_SWIFT_CODE = """
func square(_ x: Int) -> Int {
    return x * x
}

let numbers = [1, 2, 3, 4, 5]
let squares = numbers.map { square(${'$'}0) }

print("Squares: \(squares)")
""".trimIndent()

private val EXTRA_TYPESCRIPT_CODE = """
function square(x: number): number {
  return x * x;
}

const numbers: number[] = [1, 2, 3, 4, 5];
const squares = numbers.map(square);

console.log(`Squares: ${'$'}{squares.join(', ')}`);
""".trimIndent()

private val EXTRA_VB_CODE = """
Module Program
    Function Square(x As Integer) As Integer
        Return x * x
    End Function

    Sub Main()
        Dim numbers() As Integer = {1, 2, 3, 4, 5}
        For Each n In numbers
            Console.WriteLine(${'$'}"Square of {n} is {Square(n)}")
        Next
    End Sub
End Module
""".trimIndent()

private val EXTRA_ADA_CODE = """
with Ada.Text_IO; use Ada.Text_IO;

procedure Main is
   function Square (X : Integer) return Integer is
   begin
      return X * X;
   end Square;
begin
   for I in 1 .. 5 loop
      Put_Line ("Square of" & Integer'Image (I) & " is" & Integer'Image (Square (I)));
   end loop;
end Main;
""".trimIndent()

object HatchPanes {
    val ALL: List<HatchPaneSpec> = listOf(
        HatchPaneSpec("tsx", "tsx", "TypeScript/TSX", "my-component.tsx", "core", CORE_TSX_CODE),
        HatchPaneSpec("javascript", "javascript", "JavaScript", "script.js", "core", CORE_JAVASCRIPT_CODE),
        HatchPaneSpec("java", "java", "Java", "Main.java", "core", CORE_JAVA_CODE),
        HatchPaneSpec("html", "html", "HTML", "index.html", "core", CORE_HTML_CODE),
        HatchPaneSpec("css", "css", "CSS", "styles.css", "core", CORE_CSS_CODE),
        HatchPaneSpec("python", "python", "Python", "main.py", "core", CORE_PYTHON_CODE),
        HatchPaneSpec("rust", "rust", "Rust", "main.rs", "languages", EXTRA_RUST_CODE),
        HatchPaneSpec("go", "go", "Go", "main.go", "languages", EXTRA_GO_CODE),
        HatchPaneSpec("c", "c", "C", "main.c", "languages", EXTRA_C_CODE),
        HatchPaneSpec("cpp", "cpp", "C++", "main.cpp", "languages", EXTRA_CPP_CODE),
        HatchPaneSpec("csharp", "csharp", "C#", "Program.cs", "languages", EXTRA_CSHARP_CODE),
        HatchPaneSpec("coffee", "coffee", "CoffeeScript", "app.coffee", "languages", EXTRA_COFFEE_CODE),
        HatchPaneSpec("dart", "dart", "Dart", "main.dart", "languages", EXTRA_DART_CODE),
        HatchPaneSpec("dockerfile", "dockerfile", "Dockerfile", "Dockerfile", "languages", EXTRA_DOCKERFILE_CODE),
        HatchPaneSpec("erlang", "erlang", "Erlang", "hello.erl", "languages", EXTRA_ERLANG_CODE),
        HatchPaneSpec("graphql", "graphql", "GraphQL", "schema.graphql", "languages", EXTRA_GRAPHQL_CODE),
        HatchPaneSpec("haskell", "haskell", "Haskell", "Main.hs", "languages", EXTRA_HASKELL_CODE),
        HatchPaneSpec("json", "json", "JSON", "config.json", "languages", EXTRA_JSON_CODE),
        HatchPaneSpec("julia", "julia", "Julia", "main.jl", "languages", EXTRA_JULIA_CODE),
        HatchPaneSpec("kotlin", "kotlin", "Kotlin", "Main.kt", "languages", EXTRA_KOTLIN_CODE),
        HatchPaneSpec("lisp", "lisp", "Lisp", "main.lisp", "languages", EXTRA_LISP_CODE),
        HatchPaneSpec("lua", "lua", "Lua", "main.lua", "languages", EXTRA_LUA_CODE),
        HatchPaneSpec("markdown", "markdown", "Markdown", "README.md", "languages", EXTRA_MARKDOWN_CODE),
        HatchPaneSpec("matlab", "matlab", "MATLAB", "script.m", "languages", EXTRA_MATLAB_CODE),
        HatchPaneSpec("pascal", "pascal", "Pascal", "main.pas", "languages", EXTRA_PASCAL_CODE),
        HatchPaneSpec("perl", "perl", "Perl", "script.pl", "languages", EXTRA_PERL_CODE),
        HatchPaneSpec("php", "php", "PHP", "index.php", "languages", EXTRA_PHP_CODE),
        HatchPaneSpec("powershell", "powershell", "PowerShell", "script.ps1", "languages", EXTRA_POWERSHELL_CODE),
        HatchPaneSpec("r", "r", "R", "script.R", "languages", EXTRA_R_CODE),
        HatchPaneSpec("ruby", "ruby", "Ruby", "main.rb", "languages", EXTRA_RUBY_CODE),
        HatchPaneSpec("scala", "scala", "Scala", "Main.scala", "languages", EXTRA_SCALA_CODE),
        HatchPaneSpec("shellscript", "shellscript", "Shell Script", "deploy.sh", "languages", EXTRA_SHELLSCRIPT_CODE),
        HatchPaneSpec("solidity", "solidity", "Solidity", "Counter.sol", "languages", EXTRA_SOLIDITY_CODE),
        HatchPaneSpec("sql", "sql", "SQL", "query.sql", "languages", EXTRA_SQL_CODE),
        HatchPaneSpec("swift", "swift", "Swift", "main.swift", "languages", EXTRA_SWIFT_CODE),
        HatchPaneSpec("typescript", "typescript", "TypeScript", "index.ts", "languages", EXTRA_TYPESCRIPT_CODE),
        HatchPaneSpec("vb", "vb", "Visual Basic", "Program.vb", "languages", EXTRA_VB_CODE),
        HatchPaneSpec("ada", "ada", "Ada", "main.adb", "languages", EXTRA_ADA_CODE),
    )
}
