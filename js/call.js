// End-to-End Encrypted Peer-to-Peer WebRTC Voice & Video Calls
// Signaling runs exclusively over AES-256-GCM encrypted ephemeral kind:25001 events.
// Media runs directly P2P over mandatory DTLS-SRTP with a verifiable cryptographic SAS code.

import { APP_CONFIG } from "./config.js?v=3004";
import { computeCallSAS, randomId } from "./crypto.js?v=3004";

function extractDtlsFingerprint(sdp = "") {
  const m = sdp.match(/a=fingerprint:[^\r\n]+/i);
  return m ? m[0].trim() : "";
}

export class CallManager {
  constructor({ sendSignal, getIdentity, onStateChange }) {
    this.sendSignal = sendSignal;
    this.getIdentity = getIdentity;
    this.onStateChange = onStateChange;

    this.pc = null;
    this.localStream = null;
    this.remoteStream = null;
    this.screenTrack = null;
    this.pendingIce = [];
    this.timerInterval = null;
    this.ringTimeout = null;

    this.state = {
      status: "idle", // idle | outgoing | incoming | connecting | connected
      callId: null,
      peerPk: null,
      peerName: "",
      video: false,
      muted: false,
      camOff: false,
      sharingScreen: false,
      receiveOnly: false,
      minimized: false,
      sas: "",
      startedAt: 0,
      durationSec: 0,
      incomingOffer: null,
      localFp: "",
      remoteFp: "",
      peerMuted: false,
      peerCamOff: false
    };
  }

  emit() {
    this.onStateChange?.({ ...this.state, localStream: this.localStream, remoteStream: this.remoteStream });
  }

  async _acquireMedia(wantVideo) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: wantVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false
      });
      return { stream, receiveOnly: false, gotVideo: wantVideo };
    } catch (err) {
      // Fallback 1: If camera failed/missing, try audio-only
      if (wantVideo) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false
          });
          return { stream: audioOnly, receiveOnly: false, gotVideo: false };
        } catch {}
      }
      // Fallback 2: Cafe PC with no mic/camera — allow listen/watch receive-only!
      return { stream: new MediaStream(), receiveOnly: true, gotVideo: false };
    }
  }

  _createPeerConnection(peerPk, callId) {
    const pc = new RTCPeerConnection({ iceServers: APP_CONFIG.iceServers });
    this.remoteStream = new MediaStream();

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal(peerPk, {
          type: "call-ice",
          callId,
          candidate: e.candidate.toJSON()
        });
      }
    };

    pc.ontrack = (e) => {
      for (const track of e.streams[0]?.getTracks() || [e.track]) {
        if (!this.remoteStream.getTracks().some((t) => t.id === track.id)) {
          this.remoteStream.addTrack(track);
        }
      }
      this.emit();
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === "connected") {
        this.state.status = "connected";
        this.state.startedAt = Date.now();
        clearTimeout(this.ringTimeout);
        this._startTimer();
        this.emit();
      } else if (st === "failed" || st === "closed") {
        this.endCall(false, "Connection ended");
      } else if (st === "disconnected") {
        // Give brief grace period for ICE recovery
        setTimeout(() => {
          if (this.pc === pc && pc.connectionState === "disconnected") {
            this.endCall(false, "Call disconnected");
          }
        }, 7000);
      }
    };

    this.pc = pc;
    return pc;
  }

  _startTimer() {
    clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => {
      if (this.state.status === "connected" && this.state.startedAt) {
        this.state.durationSec = Math.floor((Date.now() - this.state.startedAt) / 1000);
        this.emit();
      }
    }, 1000);
  }

  async _updateSAS() {
    if (!this.state.peerPk || !this.state.callId) return;
    const id = this.getIdentity();
    try {
      this.state.sas = await computeCallSAS(
        id.sk,
        this.state.peerPk,
        this.state.callId,
        this.state.localFp,
        this.state.remoteFp
      );
      this.emit();
    } catch {}
  }

  async startCall(peerPk, peerName, video = false) {
    if (this.state.status !== "idle") throw new Error("Already in a call");
    const callId = randomId(12);
    const { stream, receiveOnly, gotVideo } = await this._acquireMedia(video);
    this.localStream = stream;

    this.state = {
      ...this.state,
      status: "outgoing",
      callId,
      peerPk,
      peerName,
      video: gotVideo,
      muted: receiveOnly,
      camOff: !gotVideo,
      sharingScreen: false,
      receiveOnly,
      minimized: false,
      sas: "",
      startedAt: 0,
      durationSec: 0,
      incomingOffer: null,
      peerMuted: false,
      peerCamOff: !video
    };

    const pc = this._createPeerConnection(peerPk, callId);
    for (const track of stream.getTracks()) pc.addTrack(track, stream);
    if (receiveOnly) {
      pc.addTransceiver("audio", { direction: "recvonly" });
      if (video) pc.addTransceiver("video", { direction: "recvonly" });
    } else if (!gotVideo && video) {
      pc.addTransceiver("video", { direction: "recvonly" });
    }

    const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    await pc.setLocalDescription(offer);
    this.state.localFp = extractDtlsFingerprint(offer.sdp);
    this.emit();

    await this.sendSignal(peerPk, {
      type: "call-offer",
      callId,
      video,
      sdp: offer.sdp
    });

    clearTimeout(this.ringTimeout);
    this.ringTimeout = setTimeout(() => {
      if (this.state.status === "outgoing" && this.state.callId === callId) {
        this.endCall(true, "No answer");
      }
    }, 38000);
  }

  async acceptIncoming() {
    if (this.state.status !== "incoming" || !this.state.incomingOffer) return;
    const { peerPk, callId, video, sdp } = this.state.incomingOffer;
    clearTimeout(this.ringTimeout);

    const { stream, receiveOnly, gotVideo } = await this._acquireMedia(video);
    this.localStream = stream;
    this.state.status = "connecting";
    this.state.receiveOnly = receiveOnly;
    this.state.muted = receiveOnly;
    this.state.camOff = !gotVideo;
    this.state.video = video || gotVideo;

    const pc = this._createPeerConnection(peerPk, callId);
    for (const track of stream.getTracks()) pc.addTrack(track, stream);

    await pc.setRemoteDescription({ type: "offer", sdp });
    this.state.remoteFp = extractDtlsFingerprint(sdp);

    for (const cand of this.pendingIce) {
      try { await pc.addIceCandidate(cand); } catch {}
    }
    this.pendingIce = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this.state.localFp = extractDtlsFingerprint(answer.sdp);
    await this._updateSAS();

    await this.sendSignal(peerPk, {
      type: "call-answer",
      callId,
      sdp: answer.sdp
    });
    this.emit();
  }

  rejectIncoming() {
    if (this.state.status !== "incoming") return;
    const { peerPk, callId } = this.state;
    this.sendSignal(peerPk, { type: "call-reject", callId });
    this._cleanup("Declined");
  }

  async handleSignal(fromPk, peerName, data) {
    const t = data?.type;
    if (!t || !t.startsWith("call-")) return;

    if (t === "call-offer") {
      if (this.state.status !== "idle") {
        this.sendSignal(fromPk, { type: "call-busy", callId: data.callId });
        return;
      }
      this.pendingIce = [];
      this.state = {
        ...this.state,
        status: "incoming",
        callId: data.callId,
        peerPk: fromPk,
        peerName: peerName || `User-${fromPk.slice(0, 5)}`,
        video: !!data.video,
        minimized: false,
        incomingOffer: { peerPk: fromPk, callId: data.callId, video: !!data.video, sdp: data.sdp }
      };
      this.emit();

      clearTimeout(this.ringTimeout);
      this.ringTimeout = setTimeout(() => {
        if (this.state.status === "incoming" && this.state.callId === data.callId) {
          this._cleanup("Missed call");
        }
      }, 36000);
      return;
    }

    if (data.callId !== this.state.callId || fromPk !== this.state.peerPk) return;

    if (t === "call-answer" && this.pc && this.state.status === "outgoing") {
      clearTimeout(this.ringTimeout);
      this.state.status = "connecting";
      this.state.remoteFp = extractDtlsFingerprint(data.sdp);
      await this.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
      for (const cand of this.pendingIce) {
        try { await this.pc.addIceCandidate(cand); } catch {}
      }
      this.pendingIce = [];
      await this._updateSAS();
      this.emit();
    } else if (t === "call-ice" && data.candidate) {
      if (this.pc && this.pc.remoteDescription) {
        try { await this.pc.addIceCandidate(data.candidate); } catch {}
      } else {
        this.pendingIce.push(data.candidate);
      }
    } else if (t === "call-reject") {
      this._cleanup("Call declined");
    } else if (t === "call-busy") {
      this._cleanup("User is in another call");
    } else if (t === "call-end") {
      this._cleanup("Call ended");
    } else if (t === "call-media-state") {
      this.state.peerMuted = !!data.muted;
      this.state.peerCamOff = !!data.camOff;
      this.emit();
    }
  }

  toggleMute() {
    if (!this.localStream) return;
    const tracks = this.localStream.getAudioTracks();
    if (!tracks.length) return;
    this.state.muted = !this.state.muted;
    tracks.forEach((t) => { t.enabled = !this.state.muted; });
    this._syncMediaState();
    this.emit();
  }

  async toggleCamera() {
    if (!this.localStream || !this.pc) return;
    const vTracks = this.localStream.getVideoTracks();
    if (vTracks.length) {
      this.state.camOff = !this.state.camOff;
      vTracks.forEach((t) => { t.enabled = !this.state.camOff; });
      this.state.video = !this.state.camOff || this.remoteStream?.getVideoTracks().length > 0;
    } else {
      try {
        const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
        const track = cam.getVideoTracks()[0];
        this.localStream.addTrack(track);
        const sender = this.pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) await sender.replaceTrack(track);
        else this.pc.addTrack(track, this.localStream);
        this.state.camOff = false;
        this.state.video = true;
      } catch {
        return false;
      }
    }
    this._syncMediaState();
    this.emit();
    return true;
  }

  async toggleScreenShare() {
    if (!this.pc) return false;
    if (this.state.sharingScreen) {
      this._stopScreenShare();
      return true;
    }
    try {
      const disp = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = disp.getVideoTracks()[0];
      this.screenTrack = track;
      const sender = this.pc.getSenders().find((s) => s.track?.kind === "video");
      if (sender) await sender.replaceTrack(track);
      else this.pc.addTrack(track, disp);
      this.state.sharingScreen = true;
      this.state.video = true;
      track.onended = () => this._stopScreenShare();
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  async _stopScreenShare() {
    if (!this.state.sharingScreen) return;
    this.screenTrack?.stop();
    this.screenTrack = null;
    this.state.sharingScreen = false;
    const camTrack = this.localStream?.getVideoTracks()[0] || null;
    const sender = this.pc?.getSenders().find((s) => s.track?.kind === "video");
    if (sender) await sender.replaceTrack(camTrack).catch(() => {});
    this.emit();
  }

  toggleMinimize() {
    this.state.minimized = !this.state.minimized;
    this.emit();
  }

  _syncMediaState() {
    if (this.state.peerPk && this.state.callId) {
      this.sendSignal(this.state.peerPk, {
        type: "call-media-state",
        callId: this.state.callId,
        muted: this.state.muted,
        camOff: this.state.camOff
      });
    }
  }

  endCall(notifyPeer = true, reason = "") {
    if (notifyPeer && this.state.peerPk && this.state.callId) {
      this.sendSignal(this.state.peerPk, { type: "call-end", callId: this.state.callId });
    }
    this._cleanup(reason);
  }

  _cleanup(reason = "") {
    clearTimeout(this.ringTimeout);
    clearInterval(this.timerInterval);
    this.screenTrack?.stop();
    this.screenTrack = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.remoteStream = null;
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.pendingIce = [];
    this.state = {
      status: "idle",
      callId: null,
      peerPk: null,
      peerName: "",
      video: false,
      muted: false,
      camOff: false,
      sharingScreen: false,
      receiveOnly: false,
      minimized: false,
      sas: "",
      startedAt: 0,
      durationSec: 0,
      incomingOffer: null,
      localFp: "",
      remoteFp: "",
      peerMuted: false,
      peerCamOff: false,
      lastReason: reason
    };
    this.emit();
  }
}
