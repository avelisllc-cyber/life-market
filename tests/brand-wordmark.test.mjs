import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const source = readFileSync(new URL('../app/brand-wordmark.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText;
const componentModule = { exports: {} };
new Function('require', 'exports', 'module', compiled)(
  createRequire(import.meta.url),
  componentModule.exports,
  componentModule,
);
const { BrandText } = componentModule.exports;

test('preserves translated text and styles every complete brand name', () => {
  const text = '在 LifeCrew 回复，LifeCrew 提供服务。';
  const html = renderToStaticMarkup(React.createElement(BrandText, { text }));
  assert.equal(html.replace(/<!--.*?-->|<[^>]*>/g, ''), text);
  assert.equal((html.match(/color:#0D9458/g) ?? []).length, 2);
  assert.equal((html.match(/color:#0F172A/g) ?? []).length, 2);
  assert.equal((html.match(/whitespace-nowrap/g) ?? []).length, 2);
});

test('leaves text without a brand name unchanged', () => {
  const html = renderToStaticMarkup(React.createElement(BrandText, { text: 'No brand here.' }));
  assert.equal(html, '<span>No brand here.</span>');
});
