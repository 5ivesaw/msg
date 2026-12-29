// End-to-End Encrypted Peer-to-Peer WebRTC Voice & Video Calls (V3 — Ultra-Reliable Cross-Browser Audio)
// Fixes ALL audio failures:
// 1. Bundles gathered IPv4/IPv6/STUN ICE candidates directly inside call-offer & call-answer SDP
//    + batches late trickle ICE into single frames (prevents Nostr relay ephemeral rate-limit drops!).
// 2. Uses RTCRtpReceiver.getSynchronizationSources().audioLevel for remote speaking indicator —
//    ZERO AudioContext.createMediaStreamSource(remoteStream) (eliminates Chromium Bug #933677 silent audio!).
// 3. Proper Unified-Plan transceiver binding on callee (setRemoteDescription FIRST, then replaceTrack + direction="sendrecv").
// 4. Separate remoteAudioStream & remoteVideoStream so <audio> exclusively plays voice cleanly.

import { APP_CONFIG } from "./config.js?v=3009";
import { computeCallSAS, randomId } from "./crypto.js?v=3009";

function extractDtlsFingerprint(sdp = "") {
  const m = sdp.match(/a=fingerprint:[^\r\n]+/i);
  return m ? m[0].trim() : "";
}

// Wait briefly (up to maxWaitMs) so host + IPv6 + STUN candidates are embedded right inside the SDP!
function waitForIceGathering(pc, maxWaitMs = 1350) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = setTimeout(finish, maxWaitMs);
    pc.addEventListener("icegatheringstatechange", onState);
  });
}

export class CallManager {
  constructor({ sendSignal, getIdentity, onStateChange, onLevels }) {
    this.sendSignal = sendSignal;
    this.getIdentity = getIdentity;
    this.onStateChange = onStateChange;
    this.onLevels = onLevels;

    this.pc = null;
    this.localStream = null;
    this.localMeterTrack = null;
    this.remoteAudioStream = null;
    this.remoteVideoStream = null;
    this.screenTrack = null;

    this.pendingIce = [];
    this.outIceBatch = [];
    this.outIceTimer = null;
    this.sdpSent = false;

    this.timerInterval = null;
    this.statsInterval = null;
    this.ringTimeout = null;
    this.disconnectTimer = null;

    // Local mic analyser ONLY (uses cloned track; NEVER touches remote WebRTC audio!)
    this.meterCtx = null;
    this.localAnalyser = null;
    this.localSrcNode = null;
    this.meterRaf = null;
    this.lastMeterEmit = 0;

    this.state = this._emptyState("");
  }

  _emptyState(reason = "") {
    return {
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
      peerJoined: false,
      peerReceiveOnly: false,
      iceState: "new",
      remoteTrackRev: 0,
      hasRemoteAudio: false,
      hasRemoteVideo: false,
      sas: "",
      startedAt: 0,
      durationSec: 0,
      incomingOffer: null,
      localFp: "",
      remoteFp: "",
      peerMuted: false,
      peerCamOff: false,
      micDeviceId: "",
      stats: { rxPackets: 0, txPackets: 0, rxBytes: 0, rttMs: null, candidateType: "" },
      lastReason: reason
    };
  }

  emit() {
    this.onStateChange?.({
      ...this.state,
      localStream: this.localStream,
      remoteStream: this.remoteVideoStream,
      remoteAudioStream: this.remoteAudioStream,
      remoteVideoStream: this.remoteVideoStream
    });
  }

  async _acquireMedia(wantVideo, deviceId = "") {
    const audioConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {})
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: wantVideo ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false
      });
      const aTrack = stream.getAudioTracks()[0];
      return {
        stream,
        receiveOnly: !aTrack,
        gotVideo: stream.getVideoTracks().length > 0,
        micDeviceId: aTrack?.getSettings?.()?.deviceId || deviceId || ""
      };
    } catch {
      if (wantVideo) {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
          const aTrack = audioOnly.getAudioTracks()[0];
          return { stream: audioOnly, receiveOnly: !aTrack, gotVideo: false, micDeviceId: aTrack?.getSettings?.()?.deviceId || "" };
        } catch {}
      }
      return { stream: new MediaStream(), receiveOnly: true, gotVideo: false, micDeviceId: "" };
    }
  }

  _startMeters() {
    this._stopMeters();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      try {
        this.meterCtx = new Ctx();
        if (this.meterCtx.state === "suspended") this.meterCtx.resume().catch(() => {});
      } catch {}
    }

    this._bindLocalMeter();
    const localBuf = new Uint8Array(128);

    const calcLocalLevel = () => {
      if (!this.localAnalyser || this.state.muted || this.state.receiveOnly) return 0;
      this.localAnalyser.getByteTimeDomainData(localBuf);
      let sum = 0;
      for (let i = 0; i < localBuf.length; i++) {
        const v = (localBuf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.min(1, Math.sqrt(sum / localBuf.length) * 3.8);
    };

    // Read remote speaking level directly from RTCRtpReceiver.getSynchronizationSources()!
    // ZERO WebAudio interference on remote <audio> playback sink (fixes Chromium Bug #933677!).
    const calcRemoteLevel = () => {
      if (!this.pc || this.state.status !== "connected") return 0;
      try {
        for (const rcv of this.pc.getReceivers()) {
          if (rcv.track?.kind === "audio" && typeof rcv.getSynchronizationSources === "function") {
            const srcs = rcv.getSynchronizationSources();
            if (srcs && srcs.length > 0 && typeof srcs[0].audioLevel === "number") {
              return Math.min(1, srcs[0].audioLevel * 3.2);
            }
          }
        }
      } catch {}
      return 0;
    };

    const tick = (now) => {
      this.meterRaf = requestAnimationFrame(tick);
      if (now - this.lastMeterEmit < 75) return;
      this.lastMeterEmit = now;
      if (this.meterCtx?.state === "suspended") this.meterCtx.resume().catch(() => {});
      const localLevel = calcLocalLevel();
      const remoteLevel = calcRemoteLevel();
      this.onLevels?.({
        localLevel,
        remoteLevel,
        localSpeaking: localLevel > 0.08,
        remoteSpeaking: remoteLevel > 0.04
      });
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  _bindLocalMeter() {
    if (!this.meterCtx) return;
    try {
      if (this.localSrcNode) { this.localSrcNode.disconnect(); this.localSrcNode = null; this.localAnalyser = null; }
      if (this.localMeterTrack) { this.localMeterTrack.stop(); this.localMeterTrack = null; }
      const rawTrack = this.localStream?.getAudioTracks?.()[0];
      if (rawTrack) {
        this.localMeterTrack = rawTrack.clone();
        this.localSrcNode = this.meterCtx.createMediaStreamSource(new MediaStream([this.localMeterTrack]));
        this.localAnalyser = this.meterCtx.createAnalyser();
        this.localAnalyser.fftSize = 256;
        this.localAnalyser.smoothingTimeConstant = 0.55;
        this.localSrcNode.connect(this.localAnalyser);
      }
    } catch {}
  }

  _stopMeters() {
    if (this.meterRaf) { cancelAnimationFrame(this.meterRaf); this.meterRaf = null; }
    try { this.localSrcNode?.disconnect(); } catch {}
    try { this.localMeterTrack?.stop(); } catch {}
    this.localSrcNode = null;
    this.localMeterTrack = null;
    this.localAnalyser = null;
    if (this.meterCtx) {
      this.meterCtx.close().catch(() => {});
      this.meterCtx = null;
    }
    this.onLevels?.({ localLevel: 0, remoteLevel: 0, localSpeaking: false, remoteSpeaking: false });
  }

  _startStatsPolling() {
    clearInterval(this.statsInterval);
    this.statsInterval = setInterval(async () => {
      if (!this.pc || this.state.status === "idle") return;
      try {
        const report = await this.pc.getStats();
        let rxPackets = 0, txPackets = 0, rxBytes = 0, rttMs = null, candidateType = "";
        const localCands = new Map();
        report.forEach((st) => {
          if (st.type === "local-candidate") localCands.set(st.id, st);
        });
        report.forEach((st) => {
          if (st.type === "inbound-rtp" && st.kind === "audio") {
            rxPackets = st.packetsReceived || 0;
            rxBytes = st.bytesReceived || 0;
          }
          if (st.type === "outbound-rtp" && st.kind === "audio") {
            txPackets = st.packetsSent || 0;
          }
          if (st.type === "candidate-pair" && (st.selected || st.state === "succeeded")) {
            if (typeof st.currentRoundTripTime === "number") rttMs = Math.round(st.currentRoundTripTime * 1000);
            const lc = localCands.get(st.localCandidateId);
            if (lc) {
              const isV6 = typeof lc.address === "string" && lc.address.includes(":");
              candidateType = lc.candidateType === "relay" ? "Relay" : (isV6 ? "Direct IPv6" : "Direct P2P");
            }
          }
        });
        this.state.stats = { rxPackets, txPackets, rxBytes, rttMs, candidateType };
        this.emit();
      } catch {}
    }, 1500);
  }

  _markConnected() {
    if (this.state.status === "connected") return;
    this.state.status = "connected";
    this.state.peerJoined = true;
    this.state.startedAt = Date.now();
    clearTimeout(this.ringTimeout);
    clearTimeout(this.disconnectTimer);
    this._startTimer();
    this._startStatsPolling();
    this.emit();
  }

  _flushIceBatch(peerPk, callId) {
    if (!this.outIceBatch.length) return;
    const batch = this.outIceBatch.splice(0, 20);
    this.sendSignal(peerPk, { type: "call-ice-batch", callId, candidates: batch });
  }

  _createPeerConnection(peerPk, callId) {
    const pc = new RTCPeerConnection({
      iceServers: APP_CONFIG.iceServers,
      iceCandidatePoolSize: 4
    });
    this.remoteAudioStream = new MediaStream();
    this.remoteVideoStream = new MediaStream();
    this.sdpSent = false;
    this.outIceBatch = [];

    pc.onicecandidate = (e) => {
      // Only send trickle candidates that arrive AFTER bundled SDP was already transmitted, batched every 380ms!
      if (!this.sdpSent || !e.candidate) return;
      this.outIceBatch.push(e.candidate.toJSON());
      if (!this.outIceTimer) {
        this.outIceTimer = setTimeout(() => {
          this.outIceTimer = null;
          this._flushIceBatch(peerPk, callId);
        }, 380);
      }
    };

    pc.ontrack = (e) => {
      const tracks = e.streams[0]?.getTracks() || [e.track];
      const audioTracks = this.remoteAudioStream ? [...this.remoteAudioStream.getAudioTracks()] : [];
      const videoTracks = this.remoteVideoStream ? [...this.remoteVideoStream.getVideoTracks()] : [];
      for (const tr of tracks) {
        if (tr.kind === "audio" && !audioTracks.some((x) => x.id === tr.id)) audioTracks.push(tr);
        if (tr.kind === "video" && !videoTracks.some((x) => x.id === tr.id)) videoTracks.push(tr);
      }
      // Fresh MediaStream references force <audio> and <video> to rebind cleanly!
      this.remoteAudioStream = new MediaStream(audioTracks);
      this.remoteVideoStream = new MediaStream(videoTracks);
      this.state.remoteTrackRev++;
      this.state.hasRemoteAudio = audioTracks.some((t) => t.readyState !== "ended");
      this.state.hasRemoteVideo = videoTracks.some((t) => t.readyState !== "ended");
      this.emit();
    };

    const handleStateUpdate = () => {
      const ice = pc.iceConnectionState;
      const conn = pc.connectionState || ice;
      this.state.iceState = ice;

      if (conn === "connected" || ice === "connected" || ice === "completed") {
        clearTimeout(this.disconnectTimer);
        this._markConnected();
      } else if (conn === "failed" || ice === "failed") {
        if (!this._iceRestarted && this.state.status !== "idle") {
          this._iceRestarted = true;
          this.restartIce().catch(() => this.endCall(false, "Could not traverse NAT/firewall"));
        } else {
          this.endCall(false, "Connection lost (strict NAT/firewall)");
        }
      } else if (conn === "disconnected" || ice === "disconnected") {
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = setTimeout(() => {
          if (this.pc === pc && (pc.connectionState === "disconnected" || pc.iceConnectionState === "disconnected")) {
            if (!this._iceRestarted) {
              this._iceRestarted = true;
              this.restartIce().catch(() => this.endCall(false, "Call disconnected"));
            } else {
              this.endCall(false, "Call disconnected");
            }
          }
        }, 6000);
        this.emit();
      } else {
        this.emit();
      }
    };

    pc.oniceconnectionstatechange = handleStateUpdate;
    pc.onconnectionstatechange = handleStateUpdate;

    this._iceRestarted = false;
    this.pc = pc;
    return pc;
  }

  async restartIce() {
    if (!this.pc || !this.state.peerPk || !this.state.callId) return;
    try {
      this.sdpSent = false;
      const offer = await this.pc.createOffer({ iceRestart: true, offerToReceiveAudio: true, offerToReceiveVideo: true });
      await this.pc.setLocalDescription(offer);
      await waitForIceGathering(this.pc, 1300);
      this.sdpSent = true;
      await this.sendSignal(this.state.peerPk, {
        type: "call-reoffer",
        callId: this.state.callId,
        sdp: this.pc.localDescription.sdp
      });
    } catch {}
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
    const { stream, receiveOnly, gotVideo, micDeviceId } = await this._acquireMedia(video);
    this.localStream = stream;

    this.state = {
      ...this._emptyState(""),
      status: "outgoing",
      callId,
      peerPk,
      peerName,
      video: gotVideo,
      muted: receiveOnly,
      camOff: !gotVideo,
      receiveOnly,
      micDeviceId,
      peerCamOff: !video
    };

    const pc = this._createPeerConnection(peerPk, callId);
    const aTrack = stream.getAudioTracks()[0];
    const vTrack = stream.getVideoTracks()[0];

    if (aTrack) pc.addTransceiver(aTrack, { direction: "sendrecv", streams: [stream] });
    else pc.addTransceiver("audio", { direction: "recvonly" });

    if (vTrack) pc.addTransceiver(vTrack, { direction: "sendrecv", streams: [stream] });
    else if (video) pc.addTransceiver("video", { direction: "recvonly" });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this._startMeters();
    this.emit();

    // Gather all IPv4/IPv6/STUN candidates directly into the offer SDP!
    await waitForIceGathering(pc, 1350);
    if (this.pc !== pc || this.state.status === "idle") return;
    const fullSdp = pc.localDescription?.sdp || offer.sdp;
    this.state.localFp = extractDtlsFingerprint(fullSdp);
    this.sdpSent = true;

    await this.sendSignal(peerPk, {
      type: "call-offer",
      callId,
      video,
      receiveOnly,
      sdp: fullSdp
    });

    clearTimeout(this.ringTimeout);
    this.ringTimeout = setTimeout(() => {
      if (this.state.status === "outgoing" && this.state.callId === callId) {
        this.endCall(true, "No answer");
      }
    }, 42000);
  }

  async acceptIncoming() {
    if (this.state.status !== "incoming" || !this.state.incomingOffer) return;
    const { peerPk, callId, video, sdp } = this.state.incomingOffer;
    clearTimeout(this.ringTimeout);

    const { stream, receiveOnly, gotVideo, micDeviceId } = await this._acquireMedia(video);
    this.localStream = stream;
    this.state.status = "connecting";
    this.state.peerJoined = true;
    this.state.receiveOnly = receiveOnly;
    this.state.muted = receiveOnly;
    this.state.camOff = !gotVideo;
    this.state.video = video || gotVideo;
    this.state.micDeviceId = micDeviceId;
    this.emit();

    this.sendSignal(peerPk, { type: "call-joined", callId, receiveOnly, muted: receiveOnly, camOff: !gotVideo });

    const pc = this._createPeerConnection(peerPk, callId);

    // 1. Set remote offer FIRST
    await pc.setRemoteDescription({ type: "offer", sdp });
    this.state.remoteFp = extractDtlsFingerprint(sdp);

    // 2. Bind local audio/video directly onto the existing offer transceivers with direction="sendrecv"!
    const aTrack = stream.getAudioTracks()[0];
    const vTrack = stream.getVideoTracks()[0];
    const audioTx = pc.getTransceivers().find((t) => t.receiver.track?.kind === "audio");
    if (aTrack && audioTx) {
      audioTx.direction = "sendrecv";
      await audioTx.sender.replaceTrack(aTrack);
    } else if (aTrack) {
      pc.addTrack(aTrack, stream);
    }
    const videoTx = pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");
    if (vTrack && videoTx) {
      videoTx.direction = "sendrecv";
      await videoTx.sender.replaceTrack(vTrack);
    } else if (vTrack) {
      pc.addTrack(vTrack, stream);
    }

    for (const cand of this.pendingIce) {
      try { await pc.addIceCandidate(cand); } catch {}
    }
    this.pendingIce = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    this._startMeters();

    // 3. Gather all callee IPv4/IPv6/STUN ICE candidates directly into the answer SDP!
    await waitForIceGathering(pc, 1350);
    if (this.pc !== pc || this.state.status === "idle") return;
    const fullAnswerSdp = pc.localDescription?.sdp || answer.sdp;
    this.state.localFp = extractDtlsFingerprint(fullAnswerSdp);
    this.sdpSent = true;
    await this._updateSAS();

    await this.sendSignal(peerPk, {
      type: "call-answer",
      callId,
      receiveOnly,
      muted: receiveOnly,
      camOff: !gotVideo,
      sdp: fullAnswerSdp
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
        ...this._emptyState(""),
        status: "incoming",
        callId: data.callId,
        peerPk: fromPk,
        peerName: peerName || `User-${fromPk.slice(0, 5)}`,
        video: !!data.video,
        peerReceiveOnly: !!data.receiveOnly,
        incomingOffer: { peerPk: fromPk, callId: data.callId, video: !!data.video, sdp: data.sdp }
      };
      this.emit();

      clearTimeout(this.ringTimeout);
      this.ringTimeout = setTimeout(() => {
        if (this.state.status === "incoming" && this.state.callId === data.callId) {
          this._cleanup("Missed call");
        }
      }, 40000);
      return;
    }

    if (data.callId !== this.state.callId || fromPk !== this.state.peerPk) return;

    if (t === "call-joined") {
      this.state.peerJoined = true;
      this.state.peerReceiveOnly = !!data.receiveOnly;
      this.state.peerMuted = !!data.muted;
      this.state.peerCamOff = !!data.camOff;
      if (this.state.status === "outgoing") this.state.status = "connecting";
      this.emit();
    } else if (t === "call-answer" && this.pc && (this.state.status === "outgoing" || this.state.status === "connecting")) {
      clearTimeout(this.ringTimeout);
      this.state.peerJoined = true;
      this.state.peerReceiveOnly = !!data.receiveOnly;
      if (typeof data.muted === "boolean") this.state.peerMuted = data.muted;
      if (typeof data.camOff === "boolean") this.state.peerCamOff = data.camOff;
      if (this.state.status !== "connected") this.state.status = "connecting";
      this.state.remoteFp = extractDtlsFingerprint(data.sdp);
      await this.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
      for (const cand of this.pendingIce) {
        try { await this.pc.addIceCandidate(cand); } catch {}
      }
      this.pendingIce = [];
      await this._updateSAS();
      this.emit();
    } else if (t === "call-reoffer" && this.pc && data.sdp) {
      try {
        await this.pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        const ans = await this.pc.createAnswer();
        await this.pc.setLocalDescription(ans);
        await waitForIceGathering(this.pc, 1100);
        await this.sendSignal(fromPk, { type: "call-reanswer", callId: data.callId, sdp: this.pc.localDescription?.sdp || ans.sdp });
      } catch {}
    } else if (t === "call-reanswer" && this.pc && data.sdp) {
      try { await this.pc.setRemoteDescription({ type: "answer", sdp: data.sdp }); } catch {}
    } else if (t === "call-ice" && data.candidate) {
      if (this.pc && this.pc.remoteDescription) {
        try { await this.pc.addIceCandidate(data.candidate); } catch {}
      } else {
        this.pendingIce.push(data.candidate);
      }
    } else if (t === "call-ice-batch" && Array.isArray(data.candidates)) {
      for (const cand of data.candidates) {
        if (this.pc && this.pc.remoteDescription) {
          try { await this.pc.addIceCandidate(cand); } catch {}
        } else {
          this.pendingIce.push(cand);
        }
      }
    } else if (t === "call-reject") {
      this._cleanup("Call declined", "busy");
    } else if (t === "call-busy") {
      this._cleanup("User is in another call", "busy");
    } else if (t === "call-end") {
      this._cleanup("Call ended");
    } else if (t === "call-media-state") {
      this.state.peerMuted = !!data.muted;
      this.state.peerCamOff = !!data.camOff;
      this.emit();
    }
  }

  async switchMicrophone(deviceId) {
    if (!this.pc || !deviceId) return false;
    try {
      const next = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      const newTrack = next.getAudioTracks()[0];
      if (!newTrack) return false;
      newTrack.enabled = !this.state.muted;

      const oldTracks = this.localStream ? this.localStream.getAudioTracks() : [];
      oldTracks.forEach((t) => { t.stop(); this.localStream.removeTrack(t); });
      if (!this.localStream) this.localStream = new MediaStream();
      this.localStream.addTrack(newTrack);

      const audioTx = this.pc.getTransceivers().find((t) => t.receiver.track?.kind === "audio");
      if (audioTx) {
        audioTx.direction = "sendrecv";
        await audioTx.sender.replaceTrack(newTrack);
      } else {
        this.pc.addTrack(newTrack, this.localStream);
      }

      this.state.receiveOnly = false;
      this.state.micDeviceId = deviceId;
      this._bindLocalMeter();
      this._syncMediaState();
      this.emit();
      return true;
    } catch {
      return false;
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
    if (!this.localStream || !this.pc) return false;
    const vTracks = this.localStream.getVideoTracks();
    if (vTracks.length) {
      this.state.camOff = !this.state.camOff;
      vTracks.forEach((t) => { t.enabled = !this.state.camOff; });
      this.state.video = !this.state.camOff || this.state.hasRemoteVideo;
    } else {
      try {
        const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
        const track = cam.getVideoTracks()[0];
        this.localStream.addTrack(track);
        const videoTx = this.pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");
        if (videoTx) {
          videoTx.direction = "sendrecv";
          await videoTx.sender.replaceTrack(track);
        } else {
          this.pc.addTrack(track, this.localStream);
          await this.restartIce();
        }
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
      const videoTx = this.pc.getTransceivers().find((t) => t.receiver.track?.kind === "video");
      if (videoTx) {
        videoTx.direction = "sendrecv";
        await videoTx.sender.replaceTrack(track);
      } else {
        this.pc.addTrack(track, disp);
        await this.restartIce();
      }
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
    const videoTx = this.pc?.getTransceivers().find((t) => t.receiver.track?.kind === "video");
    if (videoTx) await videoTx.sender.replaceTrack(camTrack).catch(() => {});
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

  _cleanup(reason = "", endTone = "call-end") {
    clearTimeout(this.ringTimeout);
    clearTimeout(this.disconnectTimer);
    clearTimeout(this.outIceTimer);
    clearInterval(this.timerInterval);
    clearInterval(this.statsInterval);
    this._stopMeters();
    this.screenTrack?.stop();
    this.screenTrack = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.remoteAudioStream = null;
    this.remoteVideoStream = null;
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
    this.pendingIce = [];
    this.outIceBatch = [];
    this.sdpSent = false;
    this.state = { ...this._emptyState(reason), endTone };
    this.emit();
  }
}
