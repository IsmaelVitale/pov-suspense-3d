import * as THREE from "three/webgpu";

const MSG_ANIM_DURATION_SEC = 0.22;
const MSG_SLIDE_PX = 16;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function wrapTextLines(ctx, text, maxWidth) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawHandsetIcon(ctx, cx, cy, angleRad, color = "#ffffff") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 7;
  ctx.lineCap = "round";

  // Curved handset body
  ctx.beginPath();
  ctx.arc(0, 14, 24, Math.PI * 1.18, Math.PI * 1.82);
  ctx.stroke();

  // Left & right earpieces
  drawRoundedRect(ctx, -25, -4, 12, 10, 4);
  ctx.fill();
  drawRoundedRect(ctx, 13, -4, 12, 10, 4);
  ctx.fill();
  ctx.restore();
}

function resolveSignalState(spec, t) {
  const droppedByTime =
    Number.isFinite(spec?.signalDropAt) && t >= Number(spec.signalDropAt);
  const rawBars = Number.isFinite(spec?.signalBars)
    ? clamp(Math.round(Number(spec.signalBars)), 0, 4)
    : 4;
  const noService = Boolean(spec?.noService) || droppedByTime || rawBars === 0;
  return {
    noService,
    bars: noService ? 0 : rawBars,
  };
}

function formatCallDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

function evaluateScreenFrameState(activeIdx, spec, t) {
  const signal = resolveSignalState(spec, t);
  const timeText = spec?.timeText || "02:14";
  const battery = Number.isFinite(spec?.battery) ? Number(spec.battery) : 14;
  const contact = spec?.contact || "Desconhecido";
  const statusLabel = spec?.status || "online";

  if (spec?.call && typeof spec.call === "object") {
    const call = spec.call;
    const callStatus = call.status || "incoming";
    const caller = call.caller || contact;
    const subtitle = call.subtitle || "";
    const startedAt = Number.isFinite(call.startedAt)
      ? Number(call.startedAt)
      : Number(spec.t ?? 0);
    const elapsedSec = Math.max(0, Math.floor(t - startedAt));
    const animStep =
      callStatus === "incoming" || callStatus === "active"
        ? Math.floor(t * 20)
        : 0;
    const animTime = animStep / 20;

    const stateKey = [
      "call",
      activeIdx,
      timeText,
      battery,
      signal.noService ? "NS" : signal.bars,
      caller,
      subtitle,
      callStatus,
      callStatus === "active" ? elapsedSec : 0,
      animStep,
    ].join("|");

    return {
      mode: "call",
      stateKey,
      timeText,
      battery,
      signal,
      contact,
      statusLabel,
      call: {
        caller,
        subtitle,
        status: callStatus,
        elapsedSec,
        animTime,
      },
    };
  }

  const messages = Array.isArray(spec?.messages) ? spec.messages : [];
  const visibleItems = [];
  const msgKeyParts = [];
  let hasActiveTyping = false;
  let typingFrom = "them";
  let typingStep = 0;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const hasScheduledT = Number.isFinite(msg?.t);

    if (!hasScheduledT) {
      visibleItems.push({ msg, progress: 1 });
      msgKeyParts.push(`S:${msg.from || ""}:${msg.urgent ? 1 : 0}:${msg.text || ""}`);
      continue;
    }

    const msgT = Number(msg.t);
    if (t >= msgT) {
      const dt = t - msgT;
      if (dt >= MSG_ANIM_DURATION_SEC) {
        visibleItems.push({ msg, progress: 1 });
        msgKeyParts.push(`V1:${i}`);
      } else {
        const totalSteps = Math.max(1, Math.round(MSG_ANIM_DURATION_SEC * 30));
        const step = clamp(Math.floor(dt * 30) + 1, 1, totalSteps);
        const progress = clamp(step / totalSteps, 0, 1);
        visibleItems.push({ msg, progress });
        msgKeyParts.push(`Vp:${i}:${step}`);
      }
    } else if (
      !hasActiveTyping &&
      Number.isFinite(msg?.typingStart) &&
      t >= Number(msg.typingStart) &&
      t < msgT
    ) {
      hasActiveTyping = true;
      typingFrom = msg.from === "me" ? "me" : "them";
      typingStep = Math.floor(t * 20);
      msgKeyParts.push(`T:${i}:${typingStep}`);
    } else {
      msgKeyParts.push(`H:${i}`);
    }
  }

  const stateKey = [
    "msg",
    activeIdx,
    timeText,
    battery,
    signal.noService ? "NS" : signal.bars,
    contact,
    statusLabel,
    visibleItems.length,
    hasActiveTyping ? `typing:${typingStep}` : "idle",
    msgKeyParts.join(";"),
  ].join("|");

  return {
    mode: "messages",
    stateKey,
    timeText,
    battery,
    signal,
    contact,
    statusLabel,
    visibleItems,
    hasActiveTyping,
    typingFrom,
    typingTime: typingStep / 20,
  };
}

export function createPhoneScreenController() {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 960;
  const ctx = canvas.getContext("2d");

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  let lastRenderedStateKey = "";

  function drawStatusBar(W, state) {
    const { timeText, battery, signal } = state;

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "bold 28px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(timeText, 26, 44);

    // Battery indicator
    const batX = W - 82;
    const batY = 22;
    ctx.strokeStyle = "#f1f5f9";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(batX, batY, 50, 24);
    ctx.fillStyle = "#f1f5f9";
    ctx.fillRect(batX + 51, batY + 6, 5, 12);
    const fillWidth = Math.max(
      3,
      Math.round((clamp(battery, 0, 100) / 100) * 44)
    );
    ctx.fillStyle = battery <= 20 ? "#ef4444" : "#22c55e";
    ctx.fillRect(batX + 3, batY + 3, fillWidth, 18);

    const batPctText = `${battery}%`;
    ctx.fillStyle = "#e2e8f0";
    ctx.font = "bold 22px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(batPctText, batX - 10, 42);
    const batPctWidth = ctx.measureText(batPctText).width;

    // Signal bars or SEM SERVIÇO to the left of battery percentage
    const signalRightX = batX - 10 - batPctWidth - 16;
    if (signal.noService) {
      ctx.fillStyle = "#f87171";
      ctx.font = "bold 18px sans-serif";
      ctx.textAlign = "right";
      ctx.fillText("SEM SERVIÇO", signalRightX, 41);
    } else {
      const barCount = 4;
      const barW = 5;
      const barGap = 4;
      const totalBarsW = barCount * barW + (barCount - 1) * barGap;
      const startX = signalRightX - totalBarsW;
      const baseY = 44;
      const heights = [7, 12, 17, 22];

      for (let i = 0; i < barCount; i++) {
        const activeBar = i < signal.bars;
        const h = heights[i];
        ctx.fillStyle = activeBar
          ? signal.bars === 1
            ? "#fbbf24"
            : "#f1f5f9"
          : "rgba(148, 163, 184, 0.30)";
        drawRoundedRect(ctx, startX + i * (barW + barGap), baseY - h, barW, h, 2);
        ctx.fill();
      }
    }
  }

  function drawCallScreen(state) {
    const W = canvas.width;
    const H = canvas.height;
    const { call } = state;

    // Atmospheric dark smartphone call background
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (call.status === "ended") {
      grad.addColorStop(0, "#150c10");
      grad.addColorStop(0.55, "#0d0d12");
      grad.addColorStop(1, "#090a0e");
    } else {
      grad.addColorStop(0, "#0b1820");
      grad.addColorStop(0.5, "#0d161d");
      grad.addColorStop(1, "#070c10");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle status bar header strip
    ctx.fillStyle = "rgba(17, 27, 33, 0.72)";
    ctx.fillRect(0, 0, W, 62);
    drawStatusBar(W, state);

    const avatarCx = W * 0.5;
    const avatarCy = 266;
    const avatarR = 68;

    // Deterministic pulsing rings on incoming call
    if (call.status === "incoming") {
      for (let k = 0; k < 2; k++) {
        const phase = (call.animTime * 0.85 + k * 0.5) % 1;
        const ringR = avatarR + 8 + phase * 62;
        const ringAlpha = (1 - phase) * 0.48;
        ctx.save();
        ctx.strokeStyle = `rgba(74, 222, 128, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(avatarCx, avatarCy, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Caller avatar circle
    ctx.fillStyle = call.status === "ended" ? "#27232a" : "#1f2e38";
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle =
      call.status === "incoming"
        ? "rgba(74, 222, 128, 0.65)"
        : call.status === "ended"
          ? "rgba(248, 113, 113, 0.4)"
          : "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = call.status === "ended" ? "#94a3b8" : "#e2e8f0";
    ctx.font = "bold 54px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(call.caller || "?").slice(0, 1).toUpperCase(), avatarCx, avatarCy + 19);

    // Caller name (wrapped up to 2 lines cleanly)
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 42px sans-serif";
    ctx.textAlign = "center";
    const callerLines = wrapTextLines(ctx, call.caller, W - 64).slice(0, 2);
    let nextY = 398;
    for (const line of callerLines) {
      ctx.fillText(line, avatarCx, nextY);
      nextY += 48;
    }

    // Subtitle (e.g. "Número Desconhecido" / "Recepção Motel")
    if (call.subtitle) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "25px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(call.subtitle, avatarCx, nextY + 6);
      nextY += 42;
    }

    const statusY = Math.max(500, nextY + 26);

    if (call.status === "incoming") {
      ctx.fillStyle = "#4ade80";
      ctx.font = "bold 27px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Chamada recebida...", avatarCx, statusY);

      // Decline (red) & Accept (green) buttons
      const btnY = 772;
      const leftX = 132;
      const rightX = W - 132;

      // Subtle deterministic pulse behind accept button
      const pulse = 0.5 + 0.5 * Math.sin(call.animTime * Math.PI * 2.2);
      ctx.fillStyle = `rgba(34, 197, 94, ${(0.12 + pulse * 0.16).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(rightX, btnY, 58 + pulse * 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.arc(leftX, btnY, 48, 0, Math.PI * 2);
      ctx.fill();
      drawHandsetIcon(ctx, leftX, btnY, 0, "#ffffff");

      ctx.fillStyle = "#16a34a";
      ctx.beginPath();
      ctx.arc(rightX, btnY, 48, 0, Math.PI * 2);
      ctx.fill();
      drawHandsetIcon(ctx, rightX, btnY, -Math.PI * 0.72, "#ffffff");

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "22px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Recusar", leftX, btnY + 78);
      ctx.fillText("Atender", rightX, btnY + 78);
    } else if (call.status === "active") {
      ctx.fillStyle = "#f1f5f9";
      ctx.font = "bold 40px monospace";
      ctx.textAlign = "center";
      ctx.fillText(formatCallDuration(call.elapsedSec), avatarCx, statusY);

      // Subtle deterministic voice waveform
      const barCount = 11;
      const barW = 7;
      const barGap = 9;
      const totalWaveW = barCount * barW + (barCount - 1) * barGap;
      const waveStartX = avatarCx - totalWaveW * 0.5;
      const waveCenterY = statusY + 86;

      for (let i = 0; i < barCount; i++) {
        const distFromCenter = Math.abs(i - (barCount - 1) * 0.5) / ((barCount - 1) * 0.5);
        const envelope = 1.0 - distFromCenter * 0.55;
        const w1 = 0.5 + 0.5 * Math.sin(call.animTime * 7.4 + i * 1.05);
        const w2 = 0.5 + 0.5 * Math.cos(call.animTime * 4.1 - i * 1.7);
        const amp = (0.2 + 0.8 * (w1 * 0.65 + w2 * 0.35)) * envelope;
        const h = 10 + amp * 42;
        ctx.fillStyle = `rgba(74, 222, 128, ${(0.42 + amp * 0.48).toFixed(3)})`;
        drawRoundedRect(
          ctx,
          waveStartX + i * (barW + barGap),
          waveCenterY - h * 0.5,
          barW,
          h,
          3.5
        );
        ctx.fill();
      }

      // Hang-up red button
      const btnY = 776;
      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.arc(avatarCx, btnY, 50, 0, Math.PI * 2);
      ctx.fill();
      drawHandsetIcon(ctx, avatarCx, btnY, 0, "#ffffff");

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "22px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Encerrar", avatarCx, btnY + 80);
    } else {
      // status === "ended"
      ctx.fillStyle = "#e05252";
      ctx.font = "bold 29px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Chamada encerrada", avatarCx, statusY);

      const btnY = 776;
      ctx.fillStyle = "#334155";
      ctx.beginPath();
      ctx.arc(avatarCx, btnY, 46, 0, Math.PI * 2);
      ctx.fill();
      drawHandsetIcon(ctx, avatarCx, btnY, 0, "#94a3b8");
    }

    texture.needsUpdate = true;
  }

  function drawMessagesScreen(state) {
    const W = canvas.width;
    const H = canvas.height;
    const { contact, statusLabel, visibleItems, hasActiveTyping, typingFrom, typingTime } = state;

    // Dark messaging app background
    ctx.fillStyle = "#0b141a";
    ctx.fillRect(0, 0, W, H);

    // Status bar + Contact header
    ctx.fillStyle = "#111b21";
    ctx.fillRect(0, 0, W, 152);

    drawStatusBar(W, state);

    // Contact avatar & title
    ctx.fillStyle = "#2a3942";
    ctx.beginPath();
    ctx.arc(58, 106, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "bold 28px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(contact.slice(0, 1).toUpperCase(), 58, 116);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 31px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(contact, 100, 102);

    const headerStatus =
      hasActiveTyping && typingFrom === "them" && statusLabel === "online"
        ? "digitando..."
        : statusLabel;
    ctx.fillStyle = headerStatus.includes("digitando") ? "#4ade80" : "#94a3b8";
    ctx.font = "22px sans-serif";
    ctx.fillText(headerStatus, 100, 132);

    // Divider
    ctx.fillStyle = "#1f2c34";
    ctx.fillRect(0, 152, W, 3);

    // Pre-measure message bubbles so overflow scrolls deterministically to latest message
    ctx.font = "bold 31px sans-serif";
    const maxBubbleTextWidth = 376;
    const lineHeight = 40;
    const measured = [];
    let totalContentHeight = 0;

    for (let mIdx = 0; mIdx < visibleItems.length; mIdx++) {
      const { msg, progress } = visibleItems[mIdx];
      const isMe = msg.from === "me";
      const isUrgent = Boolean(msg.urgent);
      const lines = wrapTextLines(ctx, msg.text, maxBubbleTextWidth);
      let longestLine = 0;
      for (const line of lines) {
        longestLine = Math.max(longestLine, ctx.measureText(line).width);
      }
      const bubbleW = Math.min(maxBubbleTextWidth + 36, Math.max(150, longestLine + 36));
      const bubbleH = lines.length * lineHeight + 30;
      measured.push({
        kind: "msg",
        isMe,
        isUrgent,
        lines,
        bubbleW,
        bubbleH,
        progress,
      });
      totalContentHeight += bubbleH + 18;
    }

    if (hasActiveTyping) {
      const bubbleH = 58;
      measured.push({
        kind: "typing",
        isMe: typingFrom === "me",
        bubbleW: 214,
        bubbleH,
      });
      totalContentHeight += bubbleH + 18;
    }

    const listTopY = 186;
    const listClipTop = 156;
    const listClipBottom = H - 96;
    const availableH = listClipBottom - listTopY;
    const scrollOffset = Math.max(0, totalContentHeight - availableH);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, listClipTop, W, listClipBottom - listClipTop);
    ctx.clip();

    let cursorY = listTopY - scrollOffset;

    for (let i = 0; i < measured.length; i++) {
      const item = measured[i];

      if (item.kind === "typing") {
        const bubbleX = item.isMe ? W - item.bubbleW - 22 : 22;
        ctx.save();
        ctx.fillStyle = item.isMe ? "#005c4b" : "#202c33";
        drawRoundedRect(ctx, bubbleX, cursorY, item.bubbleW, item.bubbleH, 18);
        ctx.fill();

        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.lineWidth = 1.5;
        drawRoundedRect(ctx, bubbleX, cursorY, item.bubbleW, item.bubbleH, 18);
        ctx.stroke();

        ctx.fillStyle = "#94a3b8";
        ctx.font = "italic 23px sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("digitando", bubbleX + 18, cursorY + 37);

        // 3 deterministic pulsing dots
        const dotsStartX = bubbleX + 138;
        const dotBaseY = cursorY + 32;
        for (let d = 0; d < 3; d++) {
          const wave = 0.5 + 0.5 * Math.sin(typingTime * 5.6 - d * 1.05);
          const dotAlpha = 0.26 + 0.74 * wave;
          const dotShiftY = -4.5 * wave * wave;
          ctx.fillStyle = `rgba(203, 213, 225, ${dotAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dotsStartX + d * 18, dotBaseY + dotShiftY, 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        cursorY += item.bubbleH + 18;
        continue;
      }

      const eased =
        item.progress >= 1 ? 1 : 1 - Math.pow(1 - item.progress, 3);
      const slideY = (1 - eased) * MSG_SLIDE_PX;
      const bubbleX = item.isMe ? W - item.bubbleW - 22 : 22;
      const drawY = cursorY + slideY;

      ctx.save();
      ctx.globalAlpha = eased;
      ctx.font = "bold 31px sans-serif";

      ctx.fillStyle = item.isUrgent ? "#3b1518" : item.isMe ? "#005c4b" : "#202c33";
      drawRoundedRect(ctx, bubbleX, drawY, item.bubbleW, item.bubbleH, 18);
      ctx.fill();

      if (item.isUrgent) {
        ctx.strokeStyle = "#f87171";
        ctx.lineWidth = 3;
        drawRoundedRect(ctx, bubbleX, drawY, item.bubbleW, item.bubbleH, 18);
        ctx.stroke();
      }

      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "left";
      for (let li = 0; li < item.lines.length; li++) {
        ctx.fillText(item.lines[li], bubbleX + 18, drawY + 41 + li * lineHeight);
      }
      ctx.restore();

      cursorY += item.bubbleH + 18;
    }

    ctx.restore();

    // Input bar footer
    ctx.fillStyle = "#1f2c34";
    drawRoundedRect(ctx, 20, H - 84, W - 40, 56, 28);
    ctx.fill();
    ctx.fillStyle = "#8696a0";
    ctx.font = "24px sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("Mensagem...", 48, H - 48);

    texture.needsUpdate = true;
  }

  function renderState(state) {
    if (state.mode === "call") {
      drawCallScreen(state);
    } else {
      drawMessagesScreen(state);
    }
  }

  const initialState = evaluateScreenFrameState(-1, null, 0);
  lastRenderedStateKey = initialState.stateKey;
  renderState(initialState);

  return {
    texture,
    updateForTime(t, phoneScreens) {
      if (!Array.isArray(phoneScreens) || phoneScreens.length === 0) {
        return;
      }
      let activeIdx = 0;
      let active = phoneScreens[0];
      for (let i = 0; i < phoneScreens.length; i++) {
        const screen = phoneScreens[i];
        if ((screen.t ?? 0) <= t) {
          activeIdx = i;
          active = screen;
        }
      }

      const nextState = evaluateScreenFrameState(activeIdx, active, t);
      if (nextState.stateKey !== lastRenderedStateKey) {
        lastRenderedStateKey = nextState.stateKey;
        renderState(nextState);
      }
    },
    dispose() {
      texture.dispose();
    },
  };
}
