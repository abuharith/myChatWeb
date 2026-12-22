import { create } from 'zustand';
import type {
  CallAck,
  CallCredentialsDTO,
  CallDTO,
  CallEndedEvent,
  CallIncomingEvent,
  CallKind,
  CallParticipantDTO,
  CallParticipantUpdate,
  CallPresenceEvent,
  CallPresenceSnapshot,
  CallQualityEvent,
  CallScope,
  CallTokenDTO,
  ConnectionQuality,
  RtcIceCandidate,
  RtcSignalEvent,
  SignalingClientEvents,
  TurnCredentialsDTO,
} from '@voidlink/shared';
import { api } from '../lib/api';
import type { SignalingSocket } from '../lib/socket';
import { useGroupCallStore } from './groupCall';
import { claimCallRoom } from '../lib/callLeader';
import { useNotificationStore } from './notifications';

export type CallPhase =
  'idle' | 'incoming' | 'outgoing' | 'connecting' | 'active';

/** What the "Call ended" note needs to offer "Call again" for ten seconds. */
export interface EndedCall {
  conversationId: string;
  kind: CallKind;
  scope: CallScope;
  title: string;
}

interface CallState {
  phase: CallPhase;
  call: CallDTO | null;
  incoming: CallIncomingEvent | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  /** The display capture, while one is being published instead of the camera. */
  screenStream: MediaStream | null;
  muted: boolean;
  cameraOn: boolean;
  screenSharing: boolean;
  /** When the call was answered, for the overlay's elapsed timer. */
  answeredAtMs: number | null;
  /** The remote participant's latest reported connection quality. */
  quality: ConnectionQuality;
  /** The numbers behind that level, for the overlay's quality tooltip. */
  qualityStats: { rtt: number; loss: number } | null;
  error: string | null;
  endedReason: string | null;
  /** The call that just ended, while the ended note is on screen. */
  endedCall: EndedCall | null;
  /**
   * Set when another device took this account's seat in a group room, so the
   * tab that lost it says so instead of the call just vanishing.
   */
  notice: { conversationId: string; text: string } | null;
  /**
   * Group calls this account can still join, by conversation id. Pushed over
   * the socket, so the conversation list works without the chat open.
   */
  groupCalls: Record<string, CallDTO>;
  start: (conversationId: string, kind: CallKind, scope?: CallScope) => Promise<void>;
  accept: () => Promise<void>;
  /** Joins a group call that is already running (late join, reload, second device). */
  joinExisting: (call: CallDTO) => Promise<void>;
  decline: () => void;
  hangup: () => void;
  dismiss: () => void;
  toggleMute: () => void;
  toggleCamera: () => void;
  startScreenShare: () => Promise<void>;
  stopScreenShare: () => void;
  toggleScreenShare: () => void;
}

let socket: SignalingSocket | null = null;
let localUserId: string | null = null;
let pc: RTCPeerConnection | null = null;
let pendingCandidates: RTCIceCandidateInit[] = [];
let offerSent = false;
let endedNoteTimer: ReturnType<typeof setTimeout> | null = null;
let qualityTimer: ReturnType<typeof setInterval> | null = null;
/** The camera track to restore when a screen share stops. */
let cameraTrack: MediaStreamTrack | null = null;
/**
 * Bumped whenever a pending start/accept is abandoned. Media acquisition can
 * take seconds (permission prompt), so every continuation re-checks this token
 * before creating or accepting a call.
 */
let attempt = 0;
/** Held while this tab owns the LiveKit room, so another tab cannot take it. */
let roomLease: (() => void) | null = null;
let roomLeaseCallId: string | null = null;

function clearEndedNote(): void {
  if (endedNoteTimer) clearTimeout(endedNoteTimer);
  endedNoteTimer = null;
}

/** Show the corner note for ten seconds; a new call or a dismiss clears it early. */
function showEndedNote(reason: string, endedCall: EndedCall | null): void {
  clearEndedNote();
  useCallStore.setState({ ...initialState, endedReason: reason, endedCall });
  endedNoteTimer = setTimeout(() => {
    endedNoteTimer = null;
    if (useCallStore.getState().phase === 'idle') {
      useCallStore.setState({ endedReason: null, endedCall: null });
    }
  }, 10_000);
}

function endedCallOf(call: CallDTO): EndedCall {
  return {
    conversationId: call.conversationId,
    kind: call.kind,
    scope: call.scope,
    title: peerName(call) === 'Unknown' ? '' : peerName(call),
  };
}

/** Replace developer wording with a sentence a person can act on. */
function plainCallError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  if (/not configured|livekit|sfu/i.test(message)) {
    return 'Group calls are not available right now.';
  }
  if (/realtime is offline/i.test(message)) {
    return 'You are offline. Connect to the internet and try again.';
  }
  return message;
}

function releaseRoomLease(): void {
  roomLease?.();
  roomLease = null;
  roomLeaseCallId = null;
}

const initialState = {
  phase: 'idle' as CallPhase,
  call: null as CallDTO | null,
  incoming: null as CallIncomingEvent | null,
  localStream: null as MediaStream | null,
  remoteStream: null as MediaStream | null,
  screenStream: null as MediaStream | null,
  muted: false,
  cameraOn: false,
  screenSharing: false,
  answeredAtMs: null as number | null,
  quality: 'UNKNOWN' as ConnectionQuality,
  qualityStats: null as { rtt: number; loss: number } | null,
  error: null as string | null,
  endedReason: null as string | null,
  endedCall: null as EndedCall | null,
  notice: null as { conversationId: string; text: string } | null,
};

function peerId(call: CallDTO | null): string | null {
  if (!call) return null;
  return call.participants.find((row) => row.userId !== localUserId)?.userId ?? null;
}

function peerName(call: CallDTO | null): string {
  if (!call) return 'Unknown';
  return (
    call.participants.find((row) => row.userId !== localUserId)?.displayName ?? 'Unknown'
  );
}

const QUALITY_INTERVAL_MS = 5000;

/** Maps round-trip time (ms) and packet loss (0–1) to the shared quality scale. */
export function qualityLevel(rttMs: number, loss: number): ConnectionQuality {
  if (!Number.isFinite(rttMs) || rttMs <= 0) return 'UNKNOWN';
  if (rttMs <= 120 && loss <= 0.01) return 'EXCELLENT';
  if (rttMs <= 250 && loss <= 0.03) return 'GOOD';
  if (rttMs <= 500 && loss <= 0.08) return 'FAIR';
  return 'POOR';
}

function iceServers(turn: TurnCredentialsDTO | null | undefined): RTCIceServer[] {
  if (!turn) return [{ urls: 'stun:stun.l.google.com:19302' }];
  return [{ urls: turn.urls, username: turn.username, credential: turn.credential }];
}

function stopStream(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

function stopLocalStream(): void {
  stopStream(useCallStore.getState().localStream);
}

function stopQualityReporting(): void {
  if (qualityTimer) clearInterval(qualityTimer);
  qualityTimer = null;
}

/** Drops the display capture without touching the connection. */
function stopScreenShareTracks(): void {
  for (const track of useCallStore.getState().screenStream?.getTracks() ?? []) track.stop();
  cameraTrack = null;
}

function closePeer(): void {
  stopQualityReporting();
  stopScreenShareTracks();
  if (!pc) return;
  pc.onicecandidate = null;
  pc.ontrack = null;
  pc.onconnectionstatechange = null;
  pc.close();
  pc = null;
  pendingCandidates = [];
  offerSent = false;
}

function emit(event: keyof SignalingClientEvents, payload: unknown): void {
  if (!socket?.connected) return;
  (socket.emit as (name: string, body: unknown) => void)(event, payload);
}

async function emitSignal(
  kind: RtcSignalEvent['kind'],
  body: Omit<RtcSignalEvent, 'kind' | 'fromUserId'>,
): Promise<void> {
  const call = useCallStore.getState().call;
  const target = peerId(call);
  if (!call || !target) return;

  if (kind === 'ice') {
    emit('rtc:ice', { callId: call.id, toUserId: target, candidate: body.candidate });
    return;
  }
  emit(kind === 'offer' ? 'rtc:offer' : 'rtc:answer', {
    callId: call.id,
    toUserId: target,
    sdp: body.sdp,
  });
}

async function flushCandidates(): Promise<void> {
  if (!pc) return;
  const queued = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of queued) {
    await pc.addIceCandidate(candidate).catch(() => undefined);
  }
}

function createPeer(turn: TurnCredentialsDTO | null | undefined): RTCPeerConnection {
  closePeer();
  const peer = new RTCPeerConnection({ iceServers: iceServers(turn) });
  pc = peer;

  const stream = useCallStore.getState().localStream;
  if (stream) {
    for (const track of stream.getTracks()) peer.addTrack(track, stream);
  }

  peer.ontrack = (event) => {
    const remote = event.streams[0] ?? new MediaStream([event.track]);
    useCallStore.setState({ remoteStream: remote });
  };

  peer.onicecandidate = (event) => {
    if (!event.candidate) return;
    const candidate: RtcIceCandidate = {
      candidate: event.candidate.candidate,
      sdpMid: event.candidate.sdpMid,
      sdpMLineIndex: event.candidate.sdpMLineIndex,
      usernameFragment: event.candidate.usernameFragment,
    };
    void emitSignal('ice', {
      callId: useCallStore.getState().call?.id ?? '',
      candidate,
    });
  };

  peer.onconnectionstatechange = () => {
    if (pc !== peer) return;
    if (peer.connectionState === 'connected') {
      useCallStore.setState((state) => ({
        phase: 'active',
        error: null,
        answeredAtMs: state.answeredAtMs ?? Date.now(),
      }));
      startQualityReporting();
    } else if (peer.connectionState === 'disconnected') {
      useCallStore.setState({ phase: 'connecting' });
    } else if (peer.connectionState === 'failed') {
      useCallStore.setState({ error: 'The call connection failed. End the call and try again.' });
    }
  };

  // The callee can answer while the caller is still fetching TURN credentials; in
  // that case the JOINED event arrived before this connection existed.
  const call = useCallStore.getState().call;
  const calleeJoined = call?.participants.some(
    (participant) => participant.userId !== localUserId && participant.state === 'JOINED',
  );
  if (call && calleeJoined && call.initiatorId === localUserId) void makeOffer();

  return peer;
}

/**
 * Samples the live peer connection so the other side can show a quality dot.
 * The server persists the level and fans it back out as `call:quality` to the
 * rest of the call.
 */
async function sampleQuality(): Promise<void> {
  const call = useCallStore.getState().call;
  const connection = pc;
  if (!connection || !call || call.status !== 'ACTIVE') return;

  let rttMs = 0;
  let lost = 0;
  let received = 0;
  try {
    const stats = await connection.getStats();
    stats.forEach((report: Record<string, unknown>) => {
      if (report.type === 'candidate-pair' && report.state === 'succeeded') {
        const rtt = report.currentRoundTripTime;
        if (typeof rtt === 'number' && rtt > 0) rttMs = rtt * 1000;
      }
      if (report.type === 'inbound-rtp') {
        if (typeof report.packetsLost === 'number') lost += report.packetsLost;
        if (typeof report.packetsReceived === 'number') received += report.packetsReceived;
      }
    });
  } catch {
    return;
  }

  const total = lost + received;
  const loss = total > 0 ? lost / total : 0;
  emit('call:quality', {
    callId: call.id,
    rtt: Math.round(rttMs),
    loss,
    level: qualityLevel(rttMs, loss),
  });
}

function startQualityReporting(): void {
  stopQualityReporting();
  void sampleQuality();
  qualityTimer = setInterval(() => void sampleQuality(), QUALITY_INTERVAL_MS);
}

async function makeOffer(): Promise<void> {
  const call = useCallStore.getState().call;
  if (!pc || !call || offerSent || call.initiatorId !== localUserId) return;
  if (pc.signalingState !== 'stable') return;

  offerSent = true;
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (pc.localDescription?.sdp) {
      await emitSignal('offer', { callId: call.id, sdp: pc.localDescription.sdp });
    }
  } catch (error) {
    offerSent = false;
    useCallStore.setState({ error: errorMessage(error, 'Could not start the connection') });
  }
}

async function handleSignal(event: RtcSignalEvent): Promise<void> {
  const call = useCallStore.getState().call;
  if (!call || event.callId !== call.id || !pc) return;

  try {
    if (event.kind === 'offer' && event.sdp) {
      await pc.setRemoteDescription({ type: 'offer', sdp: event.sdp });
      await flushCandidates();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (pc.localDescription?.sdp) {
        await emitSignal('answer', { callId: call.id, sdp: pc.localDescription.sdp });
      }
      return;
    }

    if (event.kind === 'answer' && event.sdp) {
      await pc.setRemoteDescription({ type: 'answer', sdp: event.sdp });
      await flushCandidates();
      return;
    }

    if (event.kind === 'ice' && event.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(event.candidate);
      else pendingCandidates.push(event.candidate);
    }
  } catch (error) {
    useCallStore.setState({
      error: errorMessage(error, 'The call signal could not be applied'),
    });
  }
}

function mergeParticipant(call: CallDTO, participant: CallParticipantDTO): CallDTO {
  const exists = call.participants.some((row) => row.userId === participant.userId);
  return {
    ...call,
    participants: exists
      ? call.participants.map((row) =>
          row.userId === participant.userId ? participant : row,
        )
      : [...call.participants, participant],
  };
}

function onIncoming(event: CallIncomingEvent): void {
  const state = useCallStore.getState();
  if (state.phase !== 'idle') {
    emit('call:busy', { callId: event.callId });
    return;
  }
  clearEndedNote();
  useCallStore.setState({
    phase: 'incoming',
    incoming: event,
    error: null,
    endedReason: null,
  });
}

function onParticipant(update: CallParticipantUpdate): void {
  const state = useCallStore.getState();
  const call = state.call;

  // Another tab of this account answered: this tab's invitation is stale, so
  // drop it (and stop ringing) instead of leaving a banner beside the call.
  if (
    update.participant.userId === localUserId &&
    update.participant.state === 'JOINED' &&
    state.phase === 'incoming' &&
    state.incoming?.callId === update.callId
  ) {
    attempt += 1;
    useCallStore.setState({ ...initialState });
    return;
  }

  if (!call || update.callId !== call.id) return;

  const next = mergeParticipant(call, update.participant);
  const remoteJoined =
    update.participant.userId !== localUserId && update.participant.state === 'JOINED';

  useCallStore.setState({
    call:
      call.status === 'RINGING' && remoteJoined
        ? { ...next, status: 'ACTIVE', answeredAt: new Date().toISOString() }
        : next,
    // The callee answering is the moment the timer starts, even before the
    // media path finishes connecting.
    answeredAtMs:
      remoteJoined && state.answeredAtMs === null ? Date.now() : state.answeredAtMs,
    phase: remoteJoined && state.phase === 'outgoing' ? 'connecting' : state.phase,
  });

  if (remoteJoined && call.initiatorId === localUserId && call.scope !== 'GROUP') {
    void makeOffer();
  }
}

function onEnded(event: CallEndedEvent): void {
  const state = useCallStore.getState();
  const call = state.call;

  // A ring-out reaches a callee who never accepted: no call was ever adopted
  // here, only the invitation the banner is showing, so dismiss it.
  if (state.incoming?.callId === event.callId) {
    attempt += 1;
    closePeer();
    stopLocalStream();
    clearEndedNote();
    useCallStore.setState({ ...initialState });
    return;
  }

  // Our own hangup/decline already cleared the call; a late broadcast must not
  // resurrect an ended overlay for it.
  if (!call || call.id !== event.callId) return;

  attempt += 1;
  if (call.scope === 'GROUP') {
    useGroupCallStore.getState().leave();
    releaseRoomLease();
  }
  closePeer();
  stopLocalStream();
  // Back to idle at once so the next call is answered, not refused as busy.
  // The "Call ended" note lives beside the call phase and expires on its own.
  showEndedNote(event.reason, endedCallOf(call));
}

/**
 * The last presence sequence applied per conversation. A sync answers what was
 * true when it was asked for, which can be older than an event that has since
 * landed: the sequence is what decides, not the order the answers arrive in.
 */
const presenceSeqs = new Map<string, number>();

/** A group call becoming joinable, or ending, for the conversation list. */
function onCallPresence(event: CallPresenceEvent): void {
  if (event.seq <= (presenceSeqs.get(event.conversationId) ?? 0)) return;
  presenceSeqs.set(event.conversationId, event.seq);
  useCallStore.setState((state) => {
    const groupCalls = { ...state.groupCalls };
    if (event.call) groupCalls[event.conversationId] = event.call;
    else delete groupCalls[event.conversationId];
    return { groupCalls };
  });
}

function onCallPresenceSnapshot(snapshot: CallPresenceSnapshot): void {
  const calls = new Map(snapshot.calls.map((call) => [call.conversationId, call]));
  useCallStore.setState((state) => {
    const groupCalls = { ...state.groupCalls };
    for (const [conversationId, seq] of Object.entries(snapshot.seqs)) {
      // Something newer than this snapshot already said what happened here.
      if (seq <= (presenceSeqs.get(conversationId) ?? 0)) continue;
      presenceSeqs.set(conversationId, seq);
      const call = calls.get(conversationId);
      if (call) groupCalls[conversationId] = call;
      else delete groupCalls[conversationId];
    }
    return { groupCalls };
  });
}

function onQuality(event: CallQualityEvent): void {
  const call = useCallStore.getState().call;
  if (!call || event.callId !== call.id) return;
  // The overlay reports the other side; our own stats say nothing about them.
  if (event.userId === localUserId) return;
  useCallStore.setState({
    quality: event.level,
    qualityStats: { rtt: event.rtt, loss: event.loss },
  });
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Camera or microphone permission was denied. Allow it in the browser and try again.';
  }
  if (error instanceof Error && error.message) return plainCallError(error.message, fallback);
  return fallback;
}

/**
 * A group call's media never touches the peer connection: the server issues a
 * LiveKit token and the room publishes the tracks. Failures propagate so the
 * caller can end the call it just invited everyone to.
 */
/**
 * One room per account per browser profile: the SFU disconnects the earlier
 * session when the same identity joins twice, which looks like a random drop.
 * The losing tab throws before it has touched the server, so being refused can
 * never leave the call the winning tab is actually in.
 */
async function claimGroupRoom(callId: string): Promise<void> {
  // Idempotent: releasing and immediately re-requesting can race the lock's own
  // asynchronous release and make this tab refuse itself.
  if (roomLease && roomLeaseCallId === callId) return;

  releaseRoomLease();
  const lease = await claimCallRoom(localUserId ?? 'anonymous', callId);
  if (!lease) throw new Error('This call is already open in another tab');
  roomLease = lease.release;
  roomLeaseCallId = callId;
}

async function connectGroupCall(call: CallDTO, kind: CallKind): Promise<void> {
  await claimGroupRoom(call.id);
  let token: CallTokenDTO;
  try {
    token = await api.post<CallTokenDTO>(`/v1/calls/${call.id}/token`);
  } catch (error) {
    releaseRoomLease();
    throw error;
  }
  try {
    await useGroupCallStore.getState().join(token, kind, groupRoomClosed);
  } catch {
    // A room the browser cannot reach (plain ws:// on an HTTPS page, a
    // refused certificate, or LiveKit down) gets one plain sentence instead of
    // a technical SDK error. 1-to-1 calls never use this path.
    releaseRoomLease();
    throw new Error('Group calls are not available right now.');
  }
}

/**
 * A group room that drops on its own is either an ended call or this account
 * joining the same room from another device: the SFU serves one session per
 * identity and hands the seat to the newcomer. The second case used to look
 * like a silent hang-up, so it is named in the conversation header.
 */
function groupRoomClosed(takenOver: boolean): void {
  const conversationId = useCallStore.getState().call?.conversationId ?? null;
  releaseRoomLease();
  useCallStore.getState().dismiss();
  if (!takenOver || !conversationId) return;
  useCallStore.setState({
    notice: {
      conversationId,
      text: 'You joined this call on another device, so this tab left it.',
    },
  });
}

async function acquireMedia(kind: CallKind): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      typeof window !== 'undefined' && window.isSecureContext === false
        ? 'Calls need a secure connection. Open VoidLink with https:// in your browser, then try again.'
        : 'This browser cannot make calls. Open VoidLink in a new version of Chrome, Safari, Firefox or Edge.',
    );
  }
  return navigator.mediaDevices.getUserMedia({
    audio: true,
    video: kind === 'VIDEO' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
  });
}

export const useCallStore = create<CallState>((set, get) => ({
  ...initialState,
  groupCalls: {},

  start: async (conversationId, kind, scope = 'DIRECT') => {
    const state = get();
    if (state.phase !== 'idle') return;
    clearEndedNote();
    if (!socket?.connected) {
      set({ error: 'You are offline. Connect to the internet and try again.' });
      return;
    }

    // A group call acquires its microphone inside the LiveKit room, so it skips
    // the getUserMedia/peer-connection path entirely: one capture, not two.
    if (scope === 'GROUP') {
      const groupAttempt = ++attempt;
      set({
        phase: 'outgoing',
        answeredAtMs: null,
        quality: 'UNKNOWN',
        error: null,
        endedReason: null,
        incoming: null,
        notice: null,
      });
      socket.emit('call:invite', { conversationId, kind }, async (ack: CallAck) => {
        if (groupAttempt !== attempt) {
          if (ack.ok && ack.call) socket?.emit('call:end', { callId: ack.call.id });
          return;
        }
        if (!ack.ok || !ack.call) {
          set({
            ...initialState,
            error: plainCallError(ack.error, 'The call could not be started. Try again.'),
          });
          return;
        }

        const groupCall = ack.call;
        set({ call: groupCall });
        try {
          await connectGroupCall(groupCall, kind);
          if (groupAttempt !== attempt) return;
          set({ phase: 'active', answeredAtMs: get().answeredAtMs ?? Date.now() });
        } catch (error) {
          if (groupAttempt !== attempt) return;
          socket?.emit('call:end', { callId: groupCall.id });
          useGroupCallStore.getState().leave();
          set({
            ...initialState,
            error: errorMessage(error, 'Could not join the group call'),
          });
        }
      });
      return;
    }

    const attemptId = ++attempt;
    set({
      phase: 'outgoing',
      answeredAtMs: null,
      quality: 'UNKNOWN',
      error: null,
      endedReason: null,
      incoming: null,
    });
    try {
      const stream = await acquireMedia(kind);
      if (attemptId !== attempt) {
        // Hung up or dismissed while the permission prompt was open.
        stopStream(stream);
        return;
      }

      set({ localStream: stream, muted: false, cameraOn: kind === 'VIDEO' });
      socket.emit('call:invite', { conversationId, kind }, async (ack: CallAck) => {
        if (attemptId !== attempt) {
          // The invite landed after a local cancel: end it instead of leaving a
          // hidden call ringing on the callee's side.
          if (ack.ok && ack.call) socket?.emit('call:end', { callId: ack.call.id });
          stopStream(stream);
          return;
        }

        if (!ack.ok || !ack.call) {
          stopStream(stream);
          set({ ...initialState, error: ack.error ?? 'The call could not be started' });
          return;
        }

        set({ call: ack.call });
        try {
          const credentials = await api.get<CallCredentialsDTO>(`/v1/calls/${ack.call.id}`);
          if (attemptId !== attempt) {
            // Hangup already ended the call and cleared the store; only end it
            // here if it is somehow still the current call.
            if (useCallStore.getState().call?.id === ack.call.id) {
              socket?.emit('call:end', { callId: ack.call.id });
            }
            stopStream(stream);
            return;
          }
          createPeer(credentials.turn);
        } catch (error) {
          if (attemptId !== attempt) return;
          socket?.emit('call:end', { callId: ack.call.id });
          stopLocalStream();
          closePeer();
          set({
            ...initialState,
            error: errorMessage(error, 'Could not prepare the call'),
          });
        }
      });
    } catch (error) {
      if (attemptId !== attempt) return;
      stopLocalStream();
      set({ ...initialState, error: errorMessage(error, 'Could not start the call') });
    }
  },

  accept: async () => {
    const incoming = get().incoming;
    if (!incoming || !socket?.connected) return;
    // A double Accept must not request two tokens and open two rooms.
    if (get().phase === 'connecting' || get().phase === 'active') return;
    clearEndedNote();

    const attemptId = ++attempt;
    if (!get().call) set({ phase: 'connecting', quality: 'UNKNOWN', error: null });

    if (incoming.scope === 'GROUP') {
      try {
        const credentials = await api.get<CallCredentialsDTO>(
          `/v1/calls/${incoming.callId}`,
        );
        if (attemptId !== attempt) return;
        set({ call: credentials.call });
        // A tab that already owns this room must not accept on the account's
        // behalf and then fail to join it.
        await claimGroupRoom(incoming.callId);
        if (attemptId !== attempt) return;

        socket.emit('call:accept', { callId: incoming.callId }, async (ack: CallAck) => {
          if (attemptId !== attempt) {
            if (ack.ok && ack.call) socket?.emit('call:end', { callId: ack.call.id });
            return;
          }
          if (!ack.ok || !ack.call) {
            releaseRoomLease();
            set({ ...initialState, error: ack.error ?? 'The call is no longer available' });
            return;
          }

          const groupCall = ack.call;
          set({
            call: groupCall,
            incoming: null,
            phase: 'connecting',
            answeredAtMs: groupCall.answeredAt
              ? Date.parse(groupCall.answeredAt)
              : Date.now(),
          });
          try {
            await connectGroupCall(groupCall, incoming.kind);
            if (attemptId !== attempt) return;
            set({ phase: 'active', answeredAtMs: get().answeredAtMs ?? Date.now() });
          } catch (error) {
            if (attemptId !== attempt) return;
            // This tab accepted, so a failure to reach the room must not end the
            // call for everyone: leave this participant's seat instead.
            emit('call:leave', { callId: groupCall.id });
            useGroupCallStore.getState().leave();
            releaseRoomLease();
            set({
              ...initialState,
              error: errorMessage(error, 'Could not join the group call'),
            });
          }
        });
      } catch (error) {
        if (attemptId !== attempt) return;
        set({
          ...initialState,
          error: errorMessage(error, 'Could not join the group call'),
        });
      }
      return;
    }

    try {
      const stream = await acquireMedia(incoming.kind);
      if (attemptId !== attempt) {
        stopStream(stream);
        return;
      }

      set({
        localStream: stream,
        muted: false,
        cameraOn: incoming.kind === 'VIDEO',
      });

      // Build the peer before answering so the caller's offer cannot arrive
      // while the connection still lacks a local description target.
      const credentials = await api.get<CallCredentialsDTO>(`/v1/calls/${incoming.callId}`);
      if (attemptId !== attempt) {
        stopStream(stream);
        return;
      }

      set({ call: credentials.call });
      createPeer(credentials.turn);

      socket.emit('call:accept', { callId: incoming.callId }, (ack: CallAck) => {
        if (attemptId !== attempt) {
          if (ack.ok && ack.call) socket?.emit('call:end', { callId: ack.call.id });
          return;
        }
        if (!ack.ok || !ack.call) {
          closePeer();
          stopLocalStream();
          set({ ...initialState, error: ack.error ?? 'The call is no longer available' });
          return;
        }
        set({
          call: ack.call,
          incoming: null,
          phase: 'connecting',
          answeredAtMs: ack.call.answeredAt ? Date.parse(ack.call.answeredAt) : Date.now(),
        });
      });
    } catch (error) {
      if (attemptId !== attempt) return;
      closePeer();
      stopLocalStream();
      set({ ...initialState, error: errorMessage(error, 'Could not join the call') });
    }
  },

  joinExisting: async (call) => {
    const state = get();
    if (state.phase !== 'idle') return;
    if (call.scope !== 'GROUP' || call.status !== 'ACTIVE') return;
    clearEndedNote();
    if (!socket?.connected) {
      set({ error: 'You are offline. Connect to the internet and try again.' });
      return;
    }

    const attemptId = ++attempt;
    set({
      phase: 'connecting',
      call,
      incoming: null,
      answeredAtMs: null,
      quality: 'UNKNOWN',
      error: null,
      endedReason: null,
      notice: null,
    });

    try {
      await claimGroupRoom(call.id);
      if (attemptId !== attempt) return;

      // `call:accept` is idempotent on the server for a member already joined,
      // and re-seats a member who declined or left earlier in the same call.
      socket.emit('call:accept', { callId: call.id }, async (ack: CallAck) => {
        if (attemptId !== attempt) return;
        if (!ack.ok || !ack.call) {
          releaseRoomLease();
          set({ ...initialState, error: ack.error ?? 'Could not join the call' });
          return;
        }

        const joined = ack.call;
        set({
          call: joined,
          incoming: null,
          phase: 'connecting',
          answeredAtMs: joined.answeredAt ? Date.parse(joined.answeredAt) : Date.now(),
        });
        try {
          await connectGroupCall(joined, joined.kind);
          if (attemptId !== attempt) return;
          set({ phase: 'active', answeredAtMs: get().answeredAtMs ?? Date.now() });
        } catch (error) {
          if (attemptId !== attempt) return;
          emit('call:leave', { callId: joined.id });
          useGroupCallStore.getState().leave();
          releaseRoomLease();
          set({
            ...initialState,
            error: errorMessage(error, 'Could not join the group call'),
          });
        }
      });
    } catch (error) {
      if (attemptId !== attempt) return;
      set({ ...initialState, error: errorMessage(error, 'Could not join the group call') });
    }
  },

  decline: () => {
    attempt += 1;
    clearEndedNote();
    const incoming = get().incoming;
    if (incoming) emit('call:decline', { callId: incoming.callId });
    closePeer();
    stopLocalStream();
    set({ ...initialState });
  },

  hangup: () => {
    attempt += 1;
    clearEndedNote();
    const call = get().call;
    let note: string | null = null;
    if (call?.scope === 'GROUP') {
      // Leaving a group is not ending it: the server closes the call only when
      // its last participant is gone.
      emit('call:leave', { callId: call.id });
      useGroupCallStore.getState().leave();
      releaseRoomLease();
      note = 'LEFT_GROUP';
    } else if (call) {
      emit('call:end', { callId: call.id });
      // The late call:ended broadcast is ignored because the call is already
      // gone, so the note for our own hangup is set here.
      note = 'SELF_HANGUP';
    }
    const ended = call ? endedCallOf(call) : null;
    closePeer();
    stopLocalStream();
    if (note) showEndedNote(note, ended);
    else set({ ...initialState });
  },

  dismiss: () => {
    attempt += 1;
    useGroupCallStore.getState().leave();
    releaseRoomLease();
    clearEndedNote();
    closePeer();
    stopLocalStream();
    set({ ...initialState });
  },

  toggleMute: () => {
    const muted = !get().muted;
    for (const track of get().localStream?.getAudioTracks() ?? []) track.enabled = !muted;
    set({ muted });
    const call = get().call;
    if (call) emit('call:media', { callId: call.id, muted });
  },

  toggleCamera: () => {
    const cameraOn = !get().cameraOn;
    for (const track of get().localStream?.getVideoTracks() ?? []) track.enabled = cameraOn;
    set({ cameraOn });
    const call = get().call;
    if (call) emit('call:media', { callId: call.id, cameraOn });
  },

  /**
   * Publishes a display capture in place of the camera track. The peer keeps the
   * same video m-line, so the remote side swaps the picture without a renegotiation.
   */
  startScreenShare: async () => {
    const state = get();
    if (state.screenSharing || !pc) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      set({ error: 'This browser cannot share a screen' });
      return;
    }

    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const share = display.getVideoTracks()[0];
      if (!share) {
        stopStream(display);
        set({ error: 'The screen could not be captured' });
        return;
      }
      // A call may have ended while the picker was open.
      if (pc !== null && get().phase !== 'active' && get().phase !== 'connecting') {
        stopStream(display);
        return;
      }

      const sender = pc?.getSenders().find((row) => row.track?.kind === 'video');
      // Replacing the send track keeps the negotiated m-line; adding one would
      // need a second offer, so screen sharing stays a video-call feature.
      if (!sender) {
        stopStream(display);
        set({ error: 'Screen sharing needs a video call' });
        return;
      }
      cameraTrack = sender.track;
      await sender.replaceTrack(share);

      // The browser's own "stop sharing" control ends the track, not a click on
      // our button, so mirror that into the store as well.
      share.addEventListener('ended', () => useCallStore.getState().stopScreenShare());
      set({ screenSharing: true, screenStream: display });
      const call = get().call;
      if (call) emit('call:media', { callId: call.id, screenSharing: true });
    } catch (error) {
      set({ error: errorMessage(error, 'Could not share the screen') });
    }
  },

  stopScreenShare: () => {
    if (!get().screenSharing) return;
    const sender = pc?.getSenders().find((row) => row.track?.kind === 'video');
    if (sender)
      void sender.replaceTrack(
        cameraTrack && cameraTrack.readyState === 'live' ? cameraTrack : null,
      );
    stopScreenShareTracks();
    set({ screenSharing: false, screenStream: null });
    const call = get().call;
    if (call) emit('call:media', { callId: call.id, screenSharing: false });
  },

  toggleScreenShare: () => {
    if (get().screenSharing) get().stopScreenShare();
    else void get().startScreenShare();
  },
}));

/**
 * A snapshot of the live peer connection, used by the browser suite to prove
 * media actually flows (a running timer only proves the signaling finished).
 */
export interface CallDiagnostics {
  connectionState: RTCPeerConnectionState | 'closed' | 'none';
  iceConnectionState: RTCIceConnectionState | 'none';
  inboundAudioBytes: number;
  inboundVideoBytes: number;
  inboundVideoFrames: number;
  outboundAudioBytes: number;
}

export async function readCallDiagnostics(): Promise<CallDiagnostics | null> {
  const connection = pc;
  if (!connection) return null;

  const snapshot: CallDiagnostics = {
    connectionState: connection.connectionState,
    iceConnectionState: connection.iceConnectionState,
    inboundAudioBytes: 0,
    inboundVideoBytes: 0,
    inboundVideoFrames: 0,
    outboundAudioBytes: 0,
  };

  try {
    const stats = await connection.getStats();
    stats.forEach((report: Record<string, unknown>) => {
      if (report.type === 'inbound-rtp' && report.kind === 'audio') {
        snapshot.inboundAudioBytes = Number(report.bytesReceived ?? 0);
      }
      if (report.type === 'inbound-rtp' && report.kind === 'video') {
        snapshot.inboundVideoBytes = Number(report.bytesReceived ?? 0);
        snapshot.inboundVideoFrames = Number(report.framesDecoded ?? 0);
      }
      if (report.type === 'outbound-rtp' && report.kind === 'audio') {
        snapshot.outboundAudioBytes = Number(report.bytesSent ?? 0);
      }
    });
  } catch {
    return null;
  }

  return snapshot;
}

// Development and the browser suite only: exposes the peer connection's live
// numbers to the page, so a test can tell a connected call from a silent one.
if (import.meta.env.DEV) {
  (
    globalThis as unknown as { __voidlinkCallDiagnostics?: typeof readCallDiagnostics }
  ).__voidlinkCallDiagnostics = readCallDiagnostics;
}

/** Called once per authenticated session, after the sockets are created. */
export function bindCallSocket(userId: string, nextSocket: SignalingSocket): void {
  socket = nextSocket;
  localUserId = userId;

  nextSocket.on('call:incoming', onIncoming);
  nextSocket.on('call:notification', (event) =>
    useNotificationStore.getState().receive(event),
  );
  nextSocket.on('notification:read', (event) =>
    useNotificationStore.getState().applyRemoteRead(event.readAt, event.unreadCount),
  );
  nextSocket.on('call:participant', onParticipant);
  nextSocket.on('call:quality', onQuality);
  nextSocket.on('call:ended', onEnded);
  nextSocket.on('call:presence', onCallPresence);
  nextSocket.on('call:presence:snapshot', onCallPresenceSnapshot);
  nextSocket.on('rtc:signal', (event) => void handleSignal(event));
  nextSocket.on('connect', () => {
    // Whatever happened while this tab was offline (a miss, or a read from
    // another tab) only exists on the server; reconcile the badge on reconnect.
    void useNotificationStore.getState().load();
    // The calls already running are older than this connection: ask for them
    // instead of waiting for a transition that may never come.
    nextSocket.emit('call:presence:sync');
    const call = useCallStore.getState().call;
    if (call) nextSocket.emit('call:reconnect', { callId: call.id });
  });
}

export function resetCallSession(): void {
  attempt += 1;
  useGroupCallStore.getState().leave();
  releaseRoomLease();
  closePeer();
  stopLocalStream();
  clearEndedNote();
  socket = null;
  localUserId = null;
  useNotificationStore.getState().reset();
  // A different account may sign in next; its presence comes from its own sync.
  presenceSeqs.clear();
  useCallStore.setState({ ...initialState, groupCalls: {} });
}

export { peerName };
