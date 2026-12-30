import { Buffer } from 'buffer';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
export function randomUUID(){
  let b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;
  let s=bytesToHex(b);return [s.slice(0,8),s.slice(8,12),s.slice(12,16),s.slice(16,20),s.slice(20)].join('-');
}
if (!globalThis.crypto.randomUUID)Object.defineProperty(globalThis.crypto,'randomUUID',{value:randomUUID, configurable:true});
export function createHash(name) {
 if(name!=='sha256')throw Error("Only sha256 is used by the study service");
 const hash=sha256.create(); return {update(v){hash.update(v);return this},digest(fmt){const b=Buffer.from(hash.digest());return fmt?b.toString(fmt):b}};
}
export const Injectable=()=>v=>v;
export class Logger { warn(){} error(){} log(){} }
export class BadRequestException extends Error {status=400}
export class NotFoundException extends Error {status=404}
export class ConflictException extends Error {status=409}
export class ForbiddenException extends Error {status=403}
export class ServiceUnavailableException extends Error {status=503}
export const DEV_ADMIN_CREDENTIALS=[];
export const verifyPassword=()=>false;
export const hashPassword=()=>{throw Error("Unavailable")}, isPublishedAdminPassword=()=>false;
