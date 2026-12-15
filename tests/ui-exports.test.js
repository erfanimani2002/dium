// Static API check for the browser UI namespace.
// Run with: node tests/ui-exports.test.js
//
// Every `UI.<member>` used anywhere in the app must exist on the object that
// ui.js assigns to `window.UI`. This catches typos such as `UI.promptDialog`
// when the export is really `UI.prompt` — which used to make the «ارسال شد»
// button throw and silently do nothing.
//
// No dependencies, uses assert built-in.

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var root = path.resolve(__dirname, '..');

var ui = fs.readFileSync(path.join(root, 'site', 'ui.js'), 'utf8');
var block = ui.match(/root\.UI\s*=\s*\{([\s\S]*?)\n\s*\};/);
assert.ok(block, 'could not find the `root.UI = { … }` export block in ui.js');

var exported = new Set();
for (var km of block[1].matchAll(/([A-Za-z_$][\w$]*)\s*:/g)) exported.add(km[1]);
// members added later, e.g. `UI.foo = …`
for (var am of ui.matchAll(/UI\.([A-Za-z_$][\w$]*)\s*=/g)) exported.add(am[1]);

var files = ['app.js', 'calc.js', 'db.js', 'postimport.js', 'screens.js', 'track.js', 'ui.js'];
var missing = new Map();
for (var f of files) {
  var file = path.join(root, 'site', f);
  if (!fs.existsSync(file)) continue;
  var src = fs.readFileSync(file, 'utf8');
  for (var um of src.matchAll(/\bUI\.([A-Za-z_$][\w$]*)/g)) {
    if (!exported.has(um[1]) && !missing.has(um[1])) missing.set(um[1], f);
  }
}

if (missing.size) {
  for (var entry of missing) {
    console.error('FAIL: UI.' + entry[0] + ' is used in ' + entry[1] + ' but not exported by ui.js');
  }
  process.exit(1);
}

console.log('PASS: all ' + exported.size + ' UI members are exported and every UI.* usage resolves');