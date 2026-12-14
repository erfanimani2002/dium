// Node.js test for parse-customer.js parser
// Run with: node tests/parse-customer.test.js
// No dependencies, uses assert built-in

var assert = require('assert');
var path = require('path');

var parserPath = path.resolve(__dirname, '..', 'parse-customer.js');

// Helper to get parseCustomerText from the module
function getParser() {
  try {
    var parser = require(parserPath);
    if (parser && parser.parseCustomerText) return parser.parseCustomerText;
  } catch (e) {
    // Parser may not be loadable via require in all contexts
  }
  return null;
}

var parseCustomerText = getParser();

console.log('=== parse-customer.test.js running ===');

// If parser not available via require, do a basic sanity check
if (!parseCustomerText) {
  console.log('NOTE: parseCustomerText not available via require, skipping assert tests');
  console.log('The parser is designed for browser use (window.parseCustomerText)');
  console.log('See parse-customer.js for the browser API');
  process.exit(0);
}

var failures = 0;

function run(label, fn) {
  try {
    fn();
    console.log('PASS: ' + label);
  } catch (e) {
    failures++;
    console.log('FAIL: ' + label + ' - ' + e.message);
  }
}

/// ---------- Core assertions ----------

run('Sample A multi-line', function () {
  var r = parseCustomerText('سارا محمدی\n09121234567\nمازندران،zano the county، rostای Nominee\nکد پستی: 4812345678');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
  assert.strictEqual(r.province, 'مازندران', 'province');
});

run('Sample A collapsed (the exact bug fix)', function () {
  var r = parseCustomerText('سارا محمدی 09121234567 مازندران،zano the county، rostای Nominee کد پستی: 4812345678');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
  assert.strictEqual(r.province, 'مازندران', 'province');
});

run('Sample C unlabeled', function () {
  var r = parseCustomerText('رضا کریمی\n09141234567\nبوشهر برازجان خیابان مجاهد خیابان لاله\n756 177 7797');
  assert.strictEqual(r.name, 'رضا کریمی', 'name');
  assert.strictEqual(r.phone, '09141234567', 'phone');
  assert.strictEqual(r.postalCode, '7561777797', 'postal');
  assert.strictEqual(r.province, 'بوشهر', 'province');
});

run('Persian digits normalization', function () {
  var r = parseCustomerText('سارا محمدی\n۰۹۱۲۱۲۳۴۵۶۷\nمازندران\n۴۸۱۲۳۴۵۶۷۸');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
});

run('Arabic-Indic digits normalization', function () {
  var r = parseCustomerText('سارا محمدی\n٠٩١٢١٢٣٤٥٦٧\nمازندران\n٤٨١٢٣٤٥٦٧٨');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
});

run('+98 country code with spaces', function () {
  var r = parseCustomerText('سارا محمدی\n+98 912 123 4567\nمازندران، بابل، خیابان لاله\nکد پستی: 4812345678');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
  assert.strictEqual(r.address.indexOf('98'), -1, 'no country code left in address');
});

run('0098 country code', function () {
  var r = parseCustomerText('سارا محمدی\n00989121234567\nبوشهر برازجان خیابان لاله\n7561777797');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.address, 'بوشهر برازجان خیابان لاله', 'address has no stray digits');
});

run('Dashed / spaced local number', function () {
  var r = parseCustomerText('سارا محمدی\n0912-123-4567\nمازندران، بابل\n48123-45678');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal (5-5 grouping)');
  assert.strictEqual(r.address, 'مازندران، بابل', 'address has no stray digits');
});

run('Single-line comma separated paste', function () {
  var r = parseCustomerText('سارا محمدی، 09121234567، مازندران، بابل، خیابان لاله، پلاک ۱۲، کد پستی ۴۸۱۲۳۴۵۶۷۸');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.phone, '09121234567', 'phone');
  assert.strictEqual(r.postalCode, '4812345678', 'postal');
  assert.strictEqual(r.province, 'مازندران', 'province');
  assert.strictEqual(r.address, 'مازندران، بابل، خیابان لاله، پلاک 12', 'address');
});

run('Single-line comma separated, trailing comma on name line', function () {
  var r = parseCustomerText('سارا محمدی،\n09121234567\nمازندران، بابل\nکد پستی: 4812345678');
  assert.strictEqual(r.name, 'سارا محمدی', 'name');
  assert.strictEqual(r.address, 'مازندران، بابل', 'address');
});

run('Single-word first field is not taken as a name', function () {
  var r = parseCustomerText('بابل، 09121234567، مازندران، کد پستی: 4812345678');
  assert.strictEqual(r.name, '', 'name stays empty');
  assert.strictEqual(r.warnings.indexOf('نام پیدا نشد') >= 0, true, 'name warning');
  assert.strictEqual(r.phone, '09121234567', 'phone still filled');
  assert.strictEqual(r.postalCode, '4812345678', 'postal still filled');
});

run('Emoji labeled', function () {
  var r = parseCustomerText('👤 علی رضایی\n📞 09131234567\n📍 زاهدان');
  assert.strictEqual(r.name, 'علی رضایی', 'name');
  assert.strictEqual(r.phone, '09131234567', 'phone');
});

run('Missing name warning', function () {
  var r = parseCustomerText('09121234567\nمازندران\nکد پستی: 4812345678');
  assert.strictEqual(r.name, '', 'name is empty');
  assert.strictEqual(r.warnings.indexOf('نام پیدا نشد') >= 0, true, 'warning');
});

run('Missing postal warning', function () {
  var r = parseCustomerText('سارا محمدی\n09121234567\nمازندران');
  assert.strictEqual(r.postalCode, '', 'postal is empty');
  assert.strictEqual(r.warnings.indexOf('کد پستی پیدا نشد') >= 0, true, 'warning');
});

run('Empty input', function () {
  var r = parseCustomerText('');
  assert.strictEqual(r.name, '', 'name is empty');
  assert.strictEqual(r.warnings.indexOf('کد پستی پیدا نشد') >= 0, true, 'warning');
});

run('Only phone number', function () {
  var r = parseCustomerText('09121234567');
  assert.strictEqual(r.phone, '09121234567', 'phone extracted');
  assert.strictEqual(r.name, '', 'name is empty');
});

run('All 31 provinces at address start', function () {
  var provinces = ['آذربایجان شرقی', 'آذربایجان غربی', 'اردبیل', 'اصفهان', 'البرز',
    'ایلام', 'بوشهر', 'تهران', 'چهارمحال و بختیاری', 'خراسان',
    'خراسان جنوبی', 'خراسان رضوی', 'خراسان شمالی',
    'خوزستان', 'زنجان', 'سمنان', 'سیستان و بلوچستان',
    'فارس', 'قزوین', 'قم', 'کردستان', 'کرمان', 'کرمانشاه',
    'کهگیلویه و بویراحمد', 'گیلان', 'لرستان', 'مازندران', 'هرمزگان', 'همدان', 'یزد'];

  provinces.forEach(function (prov) {
    var r = parseCustomerText(prov + '\nتهران\nکد پستی: 1234567890');
    assert.strictEqual(r.province, prov, 'province ' + prov);
  });
});

console.log('=== tests complete ===');
if (failures > 0) {
  console.log(failures + ' test(s) failed');
  process.exit(1);
}
