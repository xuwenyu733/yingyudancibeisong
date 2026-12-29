export async function buildAuthenticatedRoomUrl(activity?: RoomActivity, _design = "", _onPage?: () => boolean) {
  const profile = capturePracticeProfile();
  if (!profile.childId || !profile.session.token) throw new Error('请先选择小屋的主人。');
  const home = await request<any>('/study/today');
  requirePracticeProfile(profile);
  if(home?.child?.id!==profile.childId) throw new Error('孩子档案刚切换，请重新进入。');
  const hostId = Date.now().toString(36) + '-' + (++roomHostSequence).toString(36);
  const handoff = buildRoomUrl(profile.childId);
  const url = new URL(handoff.url,location.href);
  url.searchParams.set('roomHostId',hostId);
  const localProfile = new URLSearchParams({childId: profile.childId, grade: String(home.child.grade)});
  if(handoff.pendingPayload)localProfile.set('pending',handoff.pendingPayload);
  url.hash=localProfile.toString();
  const target=window as Window & {questTrialDisplay?:(id:string)=>string};
  target.questTrialDisplay=id=>id===hostId&&practiceProfileIsCurrent(profile)?home.child.nickname:'';
  window.addEventListener('pagehide',()=>{ delete target.questTrialDisplay },{once:true});
  url.searchParams.set('storage','local');
  if(activity)url.searchParams.set('activity',activity);
  return {url:url.href,childId:profile.childId,profile,hostId,pendingIds:handoff.pendingIds};
}
