const fs = require('node:fs');
const path = require('node:path');

// The same Git objects can be materialised with LF or CRLF. Only rewrite
// copied source text, before hashing or compiling. Never traverse junctions
// (including the dependency directory), rewrite the checkout or decode media.
const textInput = /\.(?:[cm]?js|ts|vue|css|scss|html|json|svg|xml|java|m|c|h|swift|py|plist|sql|prisma|toml|md)$/i;
function prepareTextInputs(dir) {
  for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
    if (entry.isSymbolicLink() || ['node_modules','.git','dist'].includes(entry.name)) continue;
    const name = path.join(dir,entry.name);
    if (entry.isDirectory()) { prepareTextInputs(name); continue; }
    if (!entry.isFile() || !textInput.test(entry.name)) continue;
    const bytes = fs.readFileSync(name);
    if (!bytes.includes('\r\n')) continue;
    if (bytes.includes(0)) throw Error('Expected text input in the staging directory: '+entry.name);
    const raw = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    fs.writeFileSync(name,raw.replaceAll('\r\n','\n'));
  }
}
module.exports = {prepareTextInputs};
