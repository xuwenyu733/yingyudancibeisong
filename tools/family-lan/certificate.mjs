import { randomBytes, X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

export function privateAddress(ip) {
  return isIP(ip) === 4 && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}

// Test-only CA. Its public certificate is trusted only inside the paired
// Android application. Nothing is installed in a system trust store.
export function certificate(folder, ip, openssl = 'openssl') {
  if (!privateAddress(ip)) throw Error('请选择已连接的家庭网络 IPv4 地址。');
  const cwd = resolve(folder);
  mkdirSync(cwd,{ recursive:true, mode:0o700 });
  const run = (...args) => execFileSync(openssl,args,{ cwd, stdio:['ignore','pipe','pipe'], windowsHide:true,timeout:30000 });
  const exists = name => existsSync(join(cwd,name));
  const read = name => readFileSync(join(cwd,name));
  const save = (name,str) => writeFileSync(join(cwd,name),str,{mode:0o600});
  if (exists('home-ca.pem') !== exists('home-ca.key')) throw Error('家庭配对密钥不完整，停止以保护原有安装。');
  if (!exists('home-ca.pem')) {
    run('req','-new','-x509','-newkey','rsa:3072','-nodes','-sha256','-days','1460',
      '-subj','/CN=WordQuest local device tests','-keyout','home-ca.key','-out','home-ca.pem',
      '-addext','basicConstraints=critical,CA:TRUE,pathlen:0','-addext','keyUsage=critical,keyCertSign,cRLSign',
      '-addext','nameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:127.0.0.1/255.255.255.255,excluded;DNS:.');
  }
  const ca = read('home-ca.pem');
  const issuer = new X509Certificate(ca);
  if(Date.parse(issuer.validTo)<=Date.now())throw Error('家庭根证书已到期，请保留旧资料、更新证书并重新构建本机联机版。');
  const current = exists('gateway.pem') ? new X509Certificate(read('gateway.pem')) : null;
  if (!current?.checkIP(ip) || !current.verify(issuer.publicKey) || Date.parse(current.validTo) < Date.now()+86400000 || !exists('gateway.key')) {
    save('gateway.ext', [
      'basicConstraints=critical, CA:FALSE','keyUsage=critical, digitalSignature, keyEncipherment',
      'extendedKeyUsage=serverAuth','subjectAltName=IP:'+ip+',IP:127.0.0.1',
      'subjectKeyIdentifier=hash','authorityKeyIdentifier=keyid,issuer',
    ].join('\n'));
    run('req','-new','-newkey','rsa:2048','-nodes','-sha256','-subj','/CN='+ip,'-keyout','gateway.tmp.key','-out','gateway.csr');
    run('x509','-req','-sha256','-in','gateway.csr','-CA','home-ca.pem','-CAkey','home-ca.key',
      '-set_serial','0x'+randomBytes(16).toString('hex'),'-days','60','-extfile','gateway.ext','-out','gateway.tmp.pem');
    run('verify','-CAfile','home-ca.pem','-verify_ip',ip,'gateway.tmp.pem');
    for (const ext of ['key','pem']) renameSync(join(cwd,'gateway.tmp.'+ext),join(cwd,'gateway.'+ext));
  }
  const cert = read('gateway.pem');
  return {key:read('gateway.key'),cert,ca,rootExpires:issuer.validTo,fingerprint:new X509Certificate(cert).fingerprint256};
}
