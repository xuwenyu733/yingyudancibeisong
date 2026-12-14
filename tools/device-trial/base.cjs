const path = require('node:path');
if (!process.env.WQ_PROJECT || !process.env.WQ_TRIAL_WORK || path.resolve(process.env.WQ_TRIAL_WORK) !== __dirname) {
  throw new Error('Use npm run build so every trial starts from a separate empty directory.');
}
const root = path.resolve(process.env.WQ_PROJECT);
module.exports = {
  root,
  rooted: file => path.join(root,file),
  local: file => path.join(__dirname,file),
  server: file => path.join(root,'backend-English','src',file),
};
