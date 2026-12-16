// tests/shop-phone.test.js — the storefront's mobile-number normalizer.
// Regression: the checkout required exactly 10 digits, but an Iranian mobile is
// 11 («09xxxxxxxxx»), so every valid number was rejected and the form re-rendered
// empty. phoneDigits() returns the server's canonical 10-digit national form and
// isValidMobile() accepts the local, international and 0098 shapes.
//
// No dependencies; a tiny window stub lets the browser module run in Node.
// Run with: node tests/shop-phone.test.js
var assert = require('assert');
var passed = 0;
function eq(label, actual, expected) {
  assert.deepStrictEqual(actual, expected, label + ' — got ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(expected));
  passed++;
  console.log('  PASS  ' + label);
}

global.window = global;
require('../site/shop/shop-i18n.js');
var I18n = global.ShopI18n;

/* ------------------------------------------------------------ phoneDigits */
eq('local 11-digit with leading zero', I18n.phoneDigits('09121234567'), '9121234567');
eq('Persian digits', I18n.phoneDigits('۰۹۱۲۱۲۳۴۵۶۷'), '9121234567');
eq('Arabic digits', I18n.phoneDigits('٠٩١٢١٢٣٤٥٦٧'), '9121234567');
eq('national 10-digit (no zero)', I18n.phoneDigits('9121234567'), '9121234567');
eq('+98 international', I18n.phoneDigits('+98 912 123 4567'), '9121234567');
eq('98 international, no plus', I18n.phoneDigits('989121234567'), '9121234567');
eq('0098 international', I18n.phoneDigits('00989121234567'), '9121234567');
eq('spaces and dashes', I18n.phoneDigits('0912-123-4567'), '9121234567');
eq('leading/trailing whitespace', I18n.phoneDigits('  09121234567  '), '9121234567');
eq('empty stays empty', I18n.phoneDigits(''), '');
eq('non-digits only', I18n.phoneDigits('abc'), '');
eq('landline loses the leading zero', I18n.phoneDigits('02112345678'), '2112345678');

/* ---------------------------------------------------------- isValidMobile */
eq('valid local mobile', I18n.isValidMobile('09121234567'), true);
eq('valid national mobile', I18n.isValidMobile('9121234567'), true);
eq('valid Persian local mobile', I18n.isValidMobile('۰۹۱۲۱۲۳۴۵۶۷'), true);
eq('valid +98 mobile', I18n.isValidMobile('+989121234567'), true);
eq('valid 0098 mobile', I18n.isValidMobile('00989121234567'), true);
eq('empty is invalid', I18n.isValidMobile(''), false);
eq('too short is invalid', I18n.isValidMobile('091212345'), false);
eq('landline is invalid', I18n.isValidMobile('02112345678'), false);
eq('mobile not starting with 9 is invalid', I18n.isValidMobile('08123456789'), false);
eq('letters are invalid', I18n.isValidMobile('not-a-phone'), false);

console.log('\n' + passed + ' shop-phone checks passed');
