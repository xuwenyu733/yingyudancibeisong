import { BadRequestException, CanActivate, ConflictException, ExecutionContext, ForbiddenException, Injectable,
  NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { ParentUser } from '../domain/types';
import { AuthService } from './auth.service';
import { CONSENT_VERSION, FamilyLoginDto } from './dto/family-login.dto';

export class EraseDto extends FamilyLoginDto {
  @IsIn(['child', 'family']) scope!: 'child' | 'family';
  @IsOptional() @IsString() @Matches(/^[a-zA-Z0-9_-]{1,160}$/) childId?: string;
  @IsString() confirmation!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @Matches(/^[a-zA-Z0-9_-]{1,160}$/, {each:true})
  confirmedChildren?: string[];
}

export class GuardianRoomDto extends FamilyLoginDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{1,160}$/) childId!:string;
  @IsOptional() @IsBoolean() enabled?:boolean;
  @IsOptional() @IsBoolean() visitsEnabled?:boolean;
  @IsOptional() @IsBoolean() sharingEnabled?:boolean;
  @IsOptional() @IsIn([true]) clearChat?:true;
}

export class RoomApprovalDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{1,160}$/) childId!:string;
  @IsOptional() @IsBoolean() enabled?:boolean;
  @IsOptional() @IsBoolean() visitsEnabled?:boolean;
  @IsOptional() @IsBoolean() sharingEnabled?:boolean;
  @IsOptional() @IsIn([true]) clearChat?:true;
  @IsOptional() @IsIn([true]) eraseRoom?:true;
}

type RoomIntent = RoomApprovalDto;

function checkpointIds(text:string|null) {
  if(text==null)return [];
  try {
    const ids:unknown=JSON.parse(text);
    if(Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&/^[a-z0-9_-]{1,160}$/i.test(id))&&new Set(ids).size===ids.length)return ids as string[];
  } catch { /* keep the original checkpoint intact */ }
  throw new ConflictException('清理进度需要服务人员核对。已暂停删除，请勿重复操作。');
}

function roomEndpoint() {
  const configured = process.env.PRIVACY_ROOM_ORIGIN?.trim() ||
    (process.env.NODE_ENV === 'development' && process.env.PORT === '3062' ? 'http://127.0.0.1:8987' : '');
  // Never resolve a cleanup destination supplied by a browser or a proxy header.
  if (configured) {
    try {
      const url = new URL(configured);
      if ((url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) &&
        !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) {
        return new URL('/api/v1/room-access/guardian', url);
      }
    } catch { /* Fail closed below. */ }
  }
  throw new ServiceUnavailableException('小屋家长服务未配置，操作未执行。');
}

@Injectable()
export class GuardianService {
  // Random, device-specific, short-lived and intentionally not persisted.
  private grants = new Map<string, { id:string; revision:number; value:string; until:number }>();
  constructor(private readonly db: PrismaService, private readonly auth: AuthService) {}

  async unlock(parent: ParentUser, dto: FamilyLoginDto, address: string) {
    if (!parent.deviceId) throw new ForbiddenException('请先登录家庭账号。');
    await this.auth.verifyFamilyCredentials(parent,dto,address);
    const now = Date.now();
    for (const [id,g] of this.grants) if (g.until <= now) this.grants.delete(id);
    if (this.grants.size >= 4096) {
      for (const first of this.grants.keys()) { this.grants.delete(first); break; }
    }
    const grant = randomBytes(32).toString('hex');
    const expiresIn = 300;
    this.grants.set(parent.deviceId,{id:parent.id,revision:parent.authRevision,value:grant,until:now+expiresIn*1000});
    return { grant, expiresIn };
  }

  lock(parent: ParentUser) {
    if (parent.deviceId) this.grants.delete(parent.deviceId);
    return { locked: true };
  }

  require(parent: ParentUser, grant?: string) {
    if (!parent.deviceId) {
      if (this.auth.browserEnabled && parent.openid.startsWith('browser_')) return;
      throw new ForbiddenException('请先绑定并登录家庭账号，再管理孩子的设置。');
    }
    const gate = this.grants.get(parent.deviceId);
    if (!gate || gate.id !== parent.id || gate.revision !== parent.authRevision ||
      gate.until <= Date.now() || !grant || gate.value !== grant) {
      throw new ForbiddenException({ code:'GUARDIAN_REQUIRED', message:'请家长验证后再修改。' });
    }
  }

  async requestReview(parent:ParentUser,grant?:string) {
    if(!parent.deviceId)throw new ForbiddenException('请登录家庭账号。');
    this.require(parent,grant);
    if(!await this.db.order.count({where:{parentId:parent.id}}))throw new BadRequestException('本家庭没有需要核对的订单。');
    await this.db.familyCredential.updateMany({where:{parentId:parent.id,reviewTicket:null},
      data:{reviewTicket:randomBytes(16).toString('hex'),reviewOpenedAt:new Date()}});
    return this.status(parent);
  }

  async status(parent: ParentUser) {
    const state = await this.db.familyCredential.findUnique({
      where:{parentId:parent.id},select:{ consentVersion:true, consentedAt:true,erasureScope:true, erasureSubjects:true,roomClearedIds:true,reviewTicket:true,reviewSeenAt:true,reviewOutcome:true,reviewClosedAt:true },
    });
    const pending=state?.erasureScope || null;
    const childId=pending?.startsWith('child:')?pending.slice(6):undefined;
    const subject=childId?await this.db.child.findFirst({where:{parentId:parent.id,id:childId},select:{nickname:true,grade:true}}):null;
    const hasOrders=!!await this.db.order.count({where:{parentId:parent.id}});
    let roomsDone=0, roomsTotal=0, needsReview=false;
    if (state&&pending) {
      try { roomsDone=checkpointIds(state.roomClearedIds).length; roomsTotal=checkpointIds(state.erasureSubjects).length; }
      catch { needsReview=true; }
    }
    return {version:state?.consentVersion,acceptedAt:state?.consentedAt,pending,
      subject, hasOrders, ticket:state?.reviewTicket,seen:!!state?.reviewSeenAt,
      roomsDone,roomsTotal,needsReview,reviewOutcome:state?.reviewOutcome,reviewClosedAt:state?.reviewClosedAt};

  }

  // Capability for a single operation and child, resolved once through the
  // learning service. Family credentials and learning bearers never leave it.
  private readonly handoffs = new Map<string,{
    owner: ParentUser; intent:string; until:number; checked:boolean;
  }>();

  private intent(dto: RoomIntent) {
    return JSON.stringify([dto.childId, dto.enabled??null, dto.visitsEnabled??null,
      dto.sharingEnabled??null, dto.clearChat===true, dto.eraseRoom===true]);
  }

  async consumeRoomApproval(header: string, data: RoomApprovalDto) {
    const deny=()=>new ForbiddenException('家长确认已失效，请重新确认。');
    if(!/^RoomGuardian [0-9a-f]{64}$/.test(header))throw deny();
    const operation = this.handoffs.get(header);
    if(!operation)throw deny();
    this.handoffs.delete(header);
    if(operation.until<=Date.now() || operation.intent!==this.intent(data))throw deny();
    const {id,deviceId,authRevision}=operation.owner;
    const deleting = ['family','child:'+data.childId];
    if(!deviceId || !await this.db.familyDevice.findFirst({
      where:{id:deviceId,parentId:id,revision:authRevision,expiresAt:{gt:new Date()},revokedAt:null,
        parent:{authRevision,children:{some:{id:data.childId}},familyLogin:{is:{
          consentVersion:CONSENT_VERSION,consentedAt:{not:null},
          ...(data.eraseRoom ? {erasureScope:{in:deleting}} :
            {OR:[{erasureScope:null},{erasureScope:{notIn:deleting}}]}),
        }}}},select:{id:true},
    }))throw deny();
    operation.checked=true;
    return { childId:data.childId };
  }

  private async delegate(url:URL,parent:ParentUser,intent:RoomIntent) {
    const header='RoomGuardian '+randomBytes(32).toString('hex');
    const entry={owner:parent,intent:this.intent(intent),until:Date.now()+10000,checked:false};
    this.handoffs.set(header,entry);
    try {
      const res = await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(7500),
        headers:{Authorization:header,'Content-Type':'application/json'},body:JSON.stringify(intent)});
      const out=await res.json() as {ok?:boolean;childId?:string;roomErased?:boolean;enabled?:boolean;
        visitsEnabled?:boolean;sharingEnabled?:boolean;chatCleared?:boolean};
      if (!entry.checked || !res.ok || out?.ok!==true) throw Error();
      return out;
    } catch {
      throw new ServiceUnavailableException('小屋未确认操作，请检查服务连接和版本。');
    } finally {
      this.handoffs.delete(header);
    }
  }

  async room(parent: ParentUser, dto: GuardianRoomDto, address:string) {
    if(!parent.deviceId || !parent.currentChildId || dto.childId!==parent.currentChildId) {
      throw new ForbiddenException('请先选好要管理的孩子。');
    }
    await this.auth.verifyFamilyCredentials(parent,dto,address);
    if(await this.auth.cleanupPending(parent))throw new ConflictException('小屋清理中，请先完成删除。');
    const {childId,enabled,visitsEnabled,sharingEnabled,clearChat}=dto;
    if([enabled,visitsEnabled,sharingEnabled,clearChat].filter(v=>v!==undefined).length>1) {
      throw new BadRequestException('请一次只调整一项小屋权限。');
    }
    const out=await this.delegate(roomEndpoint(),parent,{childId,enabled,visitsEnabled,sharingEnabled,clearChat});
    if((out.childId!==undefined && out.childId!==childId) || typeof out.enabled!=='boolean' ||
       (enabled!==undefined && out.enabled!==enabled) ||
       (visitsEnabled!==undefined && out.visitsEnabled!==visitsEnabled) ||
       (sharingEnabled!==undefined && out.sharingEnabled!==sharingEnabled) ||
       (clearChat===true && out.chatCleared!==true))throw new ServiceUnavailableException('请刷新后查看小屋权限。');
    return {ok:true, enabled:out.enabled,visitsEnabled:out.visitsEnabled,
      sharingEnabled:out.sharingEnabled,chatCleared:out.chatCleared};
  }

  async erase(parent: ParentUser, dto: EraseDto, address: string) {
    if (!parent.deviceId) throw new ForbiddenException('请先登录家庭账号。');
    const family = dto.scope === 'family';
    if (dto.confirmation !== (family ? '注销家庭账号' : '删除孩子档案') ||
      (!family && (!dto.childId || dto.childId !== parent.currentChildId)) || (family && dto.childId)) {
      throw new BadRequestException('请核对删除对象和确认文字。');
    }
    await this.auth.verifyFamilyCredentials(parent,dto,address);
    const key = family ? 'family' : 'child:' + dto.childId;
    const children = await this.db.child.findMany({
      where:{ parentId:parent.id, ...(!family ? {id:dto.childId} : {}) },select:{id:true},orderBy:{id:'asc'},
    });
    if (!family && !children.length) {
      const prior=await this.db.childRemoval.findFirst({where:{id:dto.childId,parentId:parent.id}});
      if (prior) return {erased:true,scope:'child',childCount:1,replayed:true};
      throw new NotFoundException('档案不存在。');
    }
    const subjects=children.map(c=>c.id);
    const sameList=(ids:string[])=>ids.length===subjects.length && ids.every((id,i)=>id===subjects[i]);
    const confirmed=dto.confirmedChildren && sameList([...dto.confirmedChildren].sort());
    if(family&&dto.confirmedChildren&&!confirmed)throw new ConflictException('已有孩子档案变更，请刷新后重新确认名单。');
    const endpoint = children.length ? roomEndpoint() : undefined;
    const checkOrders = async () => {
      if (family && await this.db.order.count({where:{parentId:parent.id}})) {
        throw new ConflictException('此账号有历史订单，须先由运营人员核对保留要求。可分别删除孩子档案。');
      }
    };
    await checkOrders();
    const done=await this.db.$transaction(async db=>{
      const checkpoint=await db.familyCredential.findUniqueOrThrow({where:{parentId:parent.id}});
      if(checkpoint.erasureScope&&checkpoint.erasureScope!==key)throw new ConflictException('请先完成待处理的删除。');
      const previous=checkpointIds(checkpoint.erasureSubjects);
      const verified=checkpointIds(checkpoint.roomClearedIds);
      if (checkpoint.erasureScope && family && (!checkpoint.erasureSubjects || !sameList(previous)) && !confirmed)
        throw new ConflictException('原注销名单有变化，请刷新并核对全部档案后重新确认。');
      if (verified.some(id=>!subjects.includes(id)))throw new ConflictException('原清理范围已变化，请联系服务人员核对。');
      const currentIds=await db.child.findMany({where:{parentId:parent.id,...(!family?{id:dto.childId}:{})},select:{id:true},orderBy:{id:'asc'}});
      if(!sameList(currentIds.map(c=>c.id)))throw new ConflictException('孩子名单已变化，请重新核对。');
      const marked=await db.familyCredential.updateMany({
        where:{parentId:parent.id,consentVersion:CONSENT_VERSION,consentedAt:{not:null},
          parent:{authRevision:parent.authRevision,devices:{some:{id:parent.deviceId,revision:parent.authRevision,revokedAt:null,expiresAt:{gt:new Date()}}}},
          erasureScope:checkpoint.erasureScope},
        data:{erasureScope:key,erasureSubjects:JSON.stringify(subjects)}
      });
      if(!marked.count)throw new ConflictException('账号状态已变化，请重新登录后再试。');
      // The external cleanup can be interrupted. Stop reminder delivery in
      // the same transaction that records withdrawal, before any room call.
      if(family)await db.reminderSetting.updateMany({
        where:{parentId:parent.id,OR:[{enabled:true},{accepted:true},{acceptedAt:{not:null}}]},
        data:{enabled:false,accepted:false,acceptedAt:null,version:{increment:1}},
      });
      return new Set(verified);
    });
    // Leave time for the gateway to receive an actionable progress response.
    const started=Date.now();
    for (const child of children) {
      if(Date.now()-started>42_000)throw new ServiceUnavailableException('已清理 '+done.size+' / '+children.length+' 间小屋。请继续核对剩余档案。');
      if (done.has(child.id)) continue;
      try {
        const out=await this.delegate(endpoint!,parent,{ childId:child.id,eraseRoom:true });
        if (!out.roomErased || out.childId !== child.id) throw Error();
        done.add(child.id);
        const saved = await this.db.familyCredential.updateMany({
          where:{parentId:parent.id,erasureScope:key,parent:{authRevision:parent.authRevision}},
          data:{roomClearedIds:JSON.stringify([...done])},
        });
        if(!saved.count) throw Error();
      } catch {
        throw new ServiceUnavailableException('小屋清理未确认，学习档案尚未删除。请稍后重试相同操作。');
      }
    }
    await this.db.$transaction(async db=>{
      const active = await db.familyCredential.findFirst({where:{parentId:parent.id,erasureScope:key,
        consentVersion:CONSENT_VERSION,consentedAt:{not:null},
        parent:{authRevision:parent.authRevision,devices:{some:{id:parent.deviceId,revision:parent.authRevision,revokedAt:null,expiresAt:{gt:new Date()}}}}}});
      if (!active) throw new ConflictException('账号状态已变化，请重新登录后确认。');
      if (family) {
        const all = await db.child.findMany({where:{parentId:parent.id},select:{id:true},orderBy:{id:'asc'}});
        if (JSON.stringify(children)!==JSON.stringify(all) || await db.order.count({where:{parentId:parent.id}})) {
          throw new ConflictException('家庭档案已变化，请核对后重试。');
        }
        await db.parent.delete({where:{id:parent.id}});
      } else {
        await db.childRemoval.create({data:{id:dto.childId!,parentId:parent.id}});
        const removed = await db.child.deleteMany({where:{parentId:parent.id,id:dto.childId}});
        if(!removed.count) throw new ConflictException('档案已变化。');
        const next = await db.child.findFirst({where:{parentId:parent.id},select:{id:true},orderBy:{createdAt:'asc'}});
        await db.parent.updateMany({where:{id:parent.id,currentChildId:dto.childId},data:{currentChildId:next?.id??null}});
        await db.familyCredential.update({where:{parentId:parent.id},data:{erasureScope:null,roomClearedIds:null,erasureSubjects:null}});
      }
    });
    this.lock(parent);
    return { erased:true, scope:dto.scope, childCount:children.length };
  }
}

@Injectable()
export class GuardianGuard implements CanActivate {
  constructor(private readonly access: GuardianService) {}
  canActivate(context: ExecutionContext) {
    const req=context.switchToHttp().getRequest<{user:ParentUser;headers:{'x-guardian-grant'?:string}}>();
    this.access.require(req.user,req.headers['x-guardian-grant']);
    return true;
  }
}
