const SERVER_URL = "https://nvmso-backend.onrender.com";
const MAX_PHOTO_CHANGES = 2;

let activeUpiString = "";
let isOrganizerVerified = false;
let verifiedOrgExamMode = "online";
let portalConfigData = {};
let currentExamQuestions = [];
let studentSessionData = null;
let examTimerInterval = null;
let isAutoSubmittingExam = false;
let isSubmittingExam = false;

let uploadedPassportPhotoDataUrl = "";
let photoChangeCount = 0;
let isPhotoLockedPermanently = false;
let lastResultPayload = null;

const SENIOR_MATHS_SUBJECTS = ["Mathematics", "Physics", "Chemistry", "Reasoning"];
const SENIOR_BIO_SUBJECTS = ["Zoology", "Botany", "Chemistry", "General Science"];

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeImageSrc(src) {
  const s = String(src || "").trim();
  return (
    /^https?:\/\/[^\s"'<>]+$/i.test(s) ||
    /^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]+$/i.test(s)
  );
}

function formatTitleCase(str) {
  return String(str ?? "")
    .trim()
    .toLowerCase()
    .replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase());
}

function isRegistrationFeeEnabled() {
  return Boolean(
    portalConfigData.registrationPaymentEnabled ??
      portalConfigData.isRegistrationPaymentRequired ??
      portalConfigData.registrationPayment ??
      false
  );
}

function isCertificateFeeEnabled() {
  return Boolean(
    portalConfigData.certificatePrintPaymentEnabled ??
      portalConfigData.isCertificatePaymentRequired ??
      portalConfigData.certificatePayment ??
      false
  );
}

function getCertificateFeeAmount() {
  return Math.max(0, Number(portalConfigData.certificatePrintFee ?? portalConfigData.certificateFee ?? 0) || 0);
}

function syncRegistrationFeeBanner() {
  const banner = document.getElementById("reg-fee-status-banner");
  if (!banner) return;
  if (!isRegistrationFeeEnabled()) {
    banner.textContent = "Registration Fee Status: FREE (Payment Switch OFF by Central Admin)";
    return;
  }
  const onFee = Number(portalConfigData.onlineFee ?? 100);
  const offFee = Number(portalConfigData.offlineFee ?? 120);
  banner.textContent = `Registration Fee Status: PAID (Online ₹${onFee} / Offline ₹${offFee})`;
}

function normalizeSubjectLabel(sub) {
  const s = String(sub || "").trim();
  const low = s.toLowerCase();
  if (!s) return "General";
  if (low === "math" || low === "maths" || low === "mathematics") return "Mathematics";
  if (low === "sci" || low === "science") return "Science";
  if (low === "gk" || low === "general knowledge") return "General Knowledge";
  if (low === "chemistry (maths)" || low === "chemistry (bio)") return "Chemistry";
  return formatTitleCase(s);
}

function getSubjectSortPriority(subjectName) {
  const low = normalizeSubjectLabel(subjectName).toLowerCase();
  if (low === "science") return 1;
  if (low === "mathematics") return 2;
  return 3;
}

function numberToWords(num) {
  const n = Math.floor(Number(num));
  if (!Number.isFinite(n)) return "Zero Only";
  if (n === 0) return "Zero Only";
  if (n < 0) return `Minus ${numberToWords(Math.abs(n))}`;

  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
  const teens = ["Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

  const chunkWords = x => {
    let out = "";
    if (x >= 100) {
      out += `${ones[Math.floor(x / 100)]} Hundred `;
      x %= 100;
    }
    if (x >= 20) {
      out += `${tens[Math.floor(x / 10)]} `;
      x %= 10;
    }
    if (x >= 10) {
      out += `${teens[x - 10]} `;
      x = 0;
    }
    if (x > 0) out += `${ones[x]} `;
    return out.trim();
  };

  let words = "";
  const rem = n % 1000;
  const thousands = Math.floor(n / 1000);
  if (thousands > 0) words += `${chunkWords(thousands)} Thousand `;
  if (rem > 0) words += chunkWords(rem);
  return `${words.trim()} Only`;
}

function formatOrdinalRank(rankVal) {
  const r = Number(rankVal);
  if (!Number.isFinite(r) || r <= 0) return "-";
  const mod100 = r % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${r}th`;
  const mod10 = r % 10;
  if (mod10 === 1) return `${r}st`;
  if (mod10 === 2) return `${r}nd`;
  if (mod10 === 3) return `${r}rd`;
  return `${r}th`;
}

function buildSafeUpiUri(upiId, payeeName, amount) {
  const cleanUpi = String(upiId || "").trim();
  const amt = Number(amount);
  if (!cleanUpi || !cleanUpi.includes("@") || !Number.isFinite(amt) || amt <= 0) return "";
  const safePayee = String(payeeName || "NVMSO").replace(/[^\w\s.-]/g, "").trim() || "NVMSO";
  return `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${encodeURIComponent(safePayee)}&am=${encodeURIComponent(String(amt))}&cu=INR`;
}

function getTodayISTDateStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function normalizeExamDateStr(student = {}) {
  const raw = String(
    student?.examDate ||
      student?.scheduledExamDate ||
      student?.selectedExamDate ||
      student?.exam_date ||
      ""
  ).trim();
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

document.addEventListener("DOMContentLoaded", () => {
  fetchPortalConfig();

  ["std-roll", "res-roll"].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", function () {
        this.value = this.value.replace(/[^0-9]/g, "");
      });
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (
      document.hidden &&
      document.getElementById("active-exam-container") &&
      !document.getElementById("active-exam-container").classList.contains("hidden")
    ) {
      alert("⚠️ WARNING: You switched tabs or minimized the browser! Suspicious activity is monitored.");
    }
  });
});

function extractClassNumber(val) {
  const digits = String(val ?? "").replace(/\D/g, "");
  return digits ? parseInt(digits, 10) : 0;
}

function getExamDurationMinutes() {
  const mins = Number(
    portalConfigData.examDurationMinutes ||
      portalConfigData.paperTimeLimit ||
      portalConfigData.durationMinutes ||
      30
  );
  return mins > 0 ? mins : 30;
}

function getConfiguredQuestionLimit() {
  const count = Number(
    portalConfigData.totalQuestions ||
      portalConfigData.questionCount ||
      portalConfigData.maxQuestions ||
      30
  );
  return count > 0 ? count : 30;
}

function updateExamMetaDisplays(actualQuestionCount) {
  const mins = getExamDurationMinutes();
  const qCount = actualQuestionCount > 0 ? actualQuestionCount : getConfiguredQuestionLimit();
  const instMinsEl = document.getElementById("inst-duration-mins");
  const instQEl = document.getElementById("inst-question-count");
  const examQEl = document.getElementById("exam-question-count");
  if (instMinsEl) instMinsEl.textContent = mins;
  if (instQEl) instQEl.textContent = qCount;
  if (examQEl) examQEl.textContent = `📝 Questions: ${qCount}`;
}

function fetchPortalConfig() {
  const statusMsg = document.getElementById("portal-status-msg");
  const regView = document.getElementById("registration-view");
  const examView = document.getElementById("exam-login-view");
  const resultView = document.getElementById("result-view");

  [regView, examView, resultView].forEach(v => v?.classList.add("hidden"));

  fetch(`${SERVER_URL}/api/portal/config`)
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success") {
        portalConfigData = data.config || {};
        activeUpiString = String(portalConfigData.adminUpiId || "narmada@upi").trim();
        updateExamMetaDisplays();
        syncRegistrationFeeBanner();

        if (portalConfigData.isResultDeclared) {
          resultView?.classList.remove("hidden");
          if (statusMsg) statusMsg.textContent = "🏆 Exam Results Officially Declared!";
        } else if (portalConfigData.isExamActive) {
          examView?.classList.remove("hidden");
          if (statusMsg) statusMsg.textContent = "✍️ Online Exam Portal is Active. Login to start.";
        } else if (portalConfigData.isRegistrationOpen) {
          regView?.classList.remove("hidden");
          if (statusMsg) statusMsg.textContent = "🟢 NVMSO Registration is Live & Active.";
        } else if (statusMsg) {
          statusMsg.textContent = "🔴 Portal is currently offline / locked by Central Admin.";
        }
      }
    })
    .catch(() => {
      if (statusMsg) statusMsg.textContent = "Server Connection Offline";
    });
}

window.fetchSchoolName = function (val) {
  const display = document.getElementById("school-name-display");
  const modeBadge = document.getElementById("display-student-exam-mode");
  const onlineSection = document.getElementById("online-payment-section");

  if (!val || val.trim().length < 4) {
    if (display) display.textContent = "";
    isOrganizerVerified = false;
    if (modeBadge) modeBadge.textContent = "Exam Conduct Mode: ENTER ORGANIZER CODE FIRST";
    onlineSection?.classList.add("hidden");
    return;
  }

  fetch(`${SERVER_URL}/api/student/verify-school`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgCode: val.trim().toUpperCase() })
  })
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success") {
        if (display) display.textContent = `✅ School Authorized: ${data.schoolName}`;
        if (modeBadge) modeBadge.textContent = `EXAM CONDUCT MODE: ${String(data.examMode || "online").toUpperCase()}`;
        isOrganizerVerified = true;
        verifiedOrgExamMode = data.examMode || "online";
        if (isRegistrationFeeEnabled() && document.getElementById("payment-mode")?.value === "online") {
          onlineSection?.classList.remove("hidden");
          renderDynamicUPIQR();
        }
      } else {
        if (display) display.textContent = "❌ Invalid Organizer Code!";
        isOrganizerVerified = false;
        onlineSection?.classList.add("hidden");
      }
    })
    .catch(() => {
      if (display) display.textContent = "⚠️ Unable to verify code right now.";
      isOrganizerVerified = false;
    });
};

function renderDynamicUPIQR() {
  const qrBox = document.getElementById("dynamic-qr-container");
  if (!qrBox) return;
  qrBox.innerHTML = "";
  if (!isOrganizerVerified || !isRegistrationFeeEnabled()) return;
  const fee =
    verifiedOrgExamMode === "offline"
      ? Number(portalConfigData.offlineFee) || 120
      : Number(portalConfigData.onlineFee) || 100;
  const upiUrl = buildSafeUpiUri(activeUpiString, "NVMSO", fee);
  if (upiUrl && typeof QRCode !== "undefined") {
    new QRCode(qrBox, { text: upiUrl, width: 160, height: 160 });
  }
}

window.openDirectUpiApp = function () {
  if (!isOrganizerVerified || !isRegistrationFeeEnabled()) return;
  const fee =
    verifiedOrgExamMode === "offline"
      ? Number(portalConfigData.offlineFee) || 120
      : Number(portalConfigData.onlineFee) || 100;
  const upiUrl = buildSafeUpiUri(activeUpiString, "NVMSO", fee);
  if (!upiUrl) {
    alert("⚠️ UPI payment configuration is unavailable right now.");
    return;
  }
  window.location.href = upiUrl;
};

window.showReviewDetailsModal = function () {
  if (!isOrganizerVerified) {
    alert("⚠️ Enter valid School Organizer Code first!");
    return;
  }
  const fields = ["org-code", "std-name", "std-mother", "std-father", "std-class", "std-roll", "std-contact"];
  for (const id of fields) {
    if (!document.getElementById(id)?.value.trim()) {
      alert("❌ Please fill out all required fields!");
      return;
    }
  }
  const selectedClassVal = document.getElementById("std-class").value;
  const isSenior = extractClassNumber(selectedClassVal) >= 11;
  const streamVal = isSenior ? (document.getElementById("std-stream")?.value || "").trim() : "";
  if (isSenior && !streamVal) {
    alert("⚠️ Please select Academic Stream (Maths or Biology) for Class 11–12!");
    return;
  }

  const schoolFullName =
    (document.getElementById("school-name-display")?.textContent || "").replace("✅ School Authorized: ", "") ||
    document.getElementById("org-code").value.toUpperCase();

  document.getElementById("review-content").innerHTML = `
    <div><strong>School Name:</strong> ${escapeHtml(schoolFullName)}</div>
    <div><strong>Coordinator Code:</strong> ${escapeHtml(document.getElementById("org-code").value.toUpperCase())}</div>
    <div><strong>Student Name:</strong> ${escapeHtml(formatTitleCase(document.getElementById("std-name").value))}</div>
    <div><strong>Mother's Name:</strong> ${escapeHtml(formatTitleCase(document.getElementById("std-mother").value))}</div>
    <div><strong>Father's Name:</strong> ${escapeHtml(formatTitleCase(document.getElementById("std-father").value))}</div>
    <div><strong>Class:</strong> Class ${escapeHtml(selectedClassVal)}${streamVal ? ` (${escapeHtml(streamVal)})` : ""}</div>
    <div><strong>Roll Number:</strong> ${escapeHtml(document.getElementById("std-roll").value)}</div>
    <div><strong>Contact Number:</strong> ${escapeHtml(document.getElementById("std-contact").value)}</div>
  `;

  document.getElementById("details-section").classList.add("hidden");
  document.getElementById("review-section").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
};

window.backToEditDetails = function () {
  document.getElementById("review-section").classList.add("hidden");
  document.getElementById("details-section").classList.remove("hidden");
};

window.proceedToPaymentFromReview = function () {
  document.getElementById("review-section").classList.add("hidden");
  if (!isRegistrationFeeEnabled()) {
    window.submitStudentRegistration(true);
    return;
  }
  document.getElementById("payment-section").classList.remove("hidden");
  handlePaymentModeChange(document.getElementById("payment-mode")?.value || "online");
  window.scrollTo({ top: 0, behavior: "smooth" });
};

window.backToDetails = function () {
  document.getElementById("payment-section").classList.add("hidden");
  document.getElementById("details-section").classList.remove("hidden");
};

window.toggleQrDisplay = function () {
  document.getElementById("dynamic-qr-container")?.classList.toggle("hidden");
};

window.handlePaymentModeChange = mode => {
  const onlineSec = document.getElementById("online-payment-section");
  const showOnline = isRegistrationFeeEnabled() && mode === "online" && isOrganizerVerified;
  onlineSec?.classList.toggle("hidden", !showOnline);
  if (showOnline) renderDynamicUPIQR();
};

window.handleClassChange = val => {
  const isSenior = extractClassNumber(val) >= 11;
  document.getElementById("senior-stream-container")?.classList.toggle("hidden", !isSenior);
  document.getElementById("stream-group")?.classList.toggle("hidden", !isSenior);
  const streamSelect = document.getElementById("std-stream");
  if (streamSelect) streamSelect.value = "";
};

window.submitStudentRegistration = function (isFreeDirect = false) {
  const feeEnabled = !isFreeDirect && isRegistrationFeeEnabled();
  const payMode = feeEnabled ? document.getElementById("payment-mode")?.value || "online" : "free";
  const utrInput = feeEnabled ? (document.getElementById("std-utr")?.value || "").trim() : "FREE_REG";

  if (feeEnabled && payMode === "online" && (!utrInput || utrInput.length < 6)) {
    alert("❌ Error: Online payment selected! Please enter a valid UTR / Transaction Reference Number.");
    return;
  }

  const classVal = document.getElementById("std-class")?.value || "";
  const isSenior = extractClassNumber(classVal) >= 11;
  const streamVal = isSenior ? (document.getElementById("std-stream")?.value || "").trim() : "";

  const payload = {
    orgCode: (document.getElementById("org-code")?.value || "").trim().toUpperCase(),
    studentName: formatTitleCase(document.getElementById("std-name")?.value || ""),
    motherName: formatTitleCase(document.getElementById("std-mother")?.value || ""),
    fatherName: formatTitleCase(document.getElementById("std-father")?.value || ""),
    studentClass: classVal,
    rollNumber: (document.getElementById("std-roll")?.value || "").trim(),
    stream: streamVal,
    contactNumber: (document.getElementById("std-contact")?.value || "").trim(),
    paymentMode: payMode,
    utrNumber: utrInput || "NOT_PROVIDED"
  };

  fetch(`${SERVER_URL}/api/student/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  })
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success") {
        alert("🎉 Registration Submitted Successfully!");
        location.reload();
      } else {
        alert("❌ Error: " + (data?.message || "Registration failed"));
      }
    })
    .catch(() => alert("❌ Network error while submitting registration."));
};

/* ---------------- PHOTO CHANGE LIMIT (MAX 2 TIMES) ---------------- */
function getPhotoMetaKey(orgCode, rollNumber) {
  return `nvmso_photo_meta_${String(orgCode || "").trim().toUpperCase()}_${String(rollNumber || "").trim()}`;
}

function readLocalPhotoMeta(orgCode, rollNumber) {
  try {
    const raw = localStorage.getItem(getPhotoMetaKey(orgCode, rollNumber));
    if (!raw) return { photo: "", changes: 0 };
    const parsed = JSON.parse(raw);
    return {
      photo: isSafeImageSrc(parsed?.photo) ? parsed.photo : "",
      changes: Math.max(0, Math.min(MAX_PHOTO_CHANGES, Number(parsed?.changes) || 0))
    };
  } catch (_) {
    return { photo: "", changes: 0 };
  }
}

function writeLocalPhotoMeta(orgCode, rollNumber, photo, changes) {
  if (!orgCode || !rollNumber) return;
  try {
    localStorage.setItem(
      getPhotoMetaKey(orgCode, rollNumber),
      JSON.stringify({
        photo: isSafeImageSrc(photo) ? photo : "",
        changes: Math.max(0, Math.min(MAX_PHOTO_CHANGES, Number(changes) || 0))
      })
    );
  } catch (_) {}
}

function syncPhotoUploadUI() {
  const inputEl = document.getElementById("res-photo");
  const wrap = document.getElementById("res-photo-preview-wrap");
  const preview = document.getElementById("res-photo-preview");
  const statusText = document.getElementById("res-photo-status-text");

  const remaining = Math.max(0, MAX_PHOTO_CHANGES - photoChangeCount);
  isPhotoLockedPermanently = photoChangeCount >= MAX_PHOTO_CHANGES;

  if (uploadedPassportPhotoDataUrl && isSafeImageSrc(uploadedPassportPhotoDataUrl)) {
    if (preview) preview.src = uploadedPassportPhotoDataUrl;
    wrap?.classList.remove("hidden");
    applyPassportPhotoToScorecard(uploadedPassportPhotoDataUrl);
  }

  if (inputEl) {
    if (isPhotoLockedPermanently) {
      inputEl.value = "";
      inputEl.disabled = true;
    } else {
      inputEl.disabled = false;
    }
  }

  if (statusText) {
    statusText.textContent = isPhotoLockedPermanently
      ? "🔒 Photo limit reached (2/2 changes used — Locked)"
      : `✅ Photo ready (${remaining} of ${MAX_PHOTO_CHANGES} changes remaining)`;
  }
}

window.handleResultPhotoUpload = function (inputEl) {
  const orgCode = (document.getElementById("res-org-code")?.value || lastResultPayload?.orgCode || "")
    .trim()
    .toUpperCase();
  const roll = (document.getElementById("res-roll")?.value || lastResultPayload?.rollNumber || "").trim();

  if (orgCode && roll) {
    const localMeta = readLocalPhotoMeta(orgCode, roll);
    photoChangeCount = Math.max(photoChangeCount, localMeta.changes);
  }

  if (photoChangeCount >= MAX_PHOTO_CHANGES) {
    isPhotoLockedPermanently = true;
    syncPhotoUploadUI();
    alert("🔒 Aapki passport photo ki 2 baar change limit poori ho chuki hai. Ab nayi photo upload nahi ho sakti.");
    if (inputEl) inputEl.value = "";
    return;
  }

  const file = inputEl?.files?.[0];
  if (!file) return;

  if (file.size > 2 * 1024 * 1024) {
    alert("⚠️ Photo size 2MB se kam rakhein.");
    inputEl.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result || "");
    if (!isSafeImageSrc(dataUrl)) {
      alert("⚠️ Invalid image format.");
      return;
    }

    photoChangeCount = Math.min(MAX_PHOTO_CHANGES, photoChangeCount + 1);
    uploadedPassportPhotoDataUrl = dataUrl;

    if (orgCode && roll) {
      writeLocalPhotoMeta(orgCode, roll, uploadedPassportPhotoDataUrl, photoChangeCount);
    }

    syncPhotoUploadUI();
  };
  reader.readAsDataURL(file);
};

function applyPassportPhotoToScorecard(photoSrc) {
  const img = document.getElementById("scorecard-student-photo");
  const placeholder = document.getElementById("scorecard-photo-placeholder");
  const src = String(photoSrc || uploadedPassportPhotoDataUrl || "").trim();
  if (img && placeholder) {
    if (src && isSafeImageSrc(src)) {
      img.src = src;
      img.classList.remove("hidden");
      placeholder.classList.add("hidden");
    } else {
      img.removeAttribute("src");
      img.classList.add("hidden");
      placeholder.classList.remove("hidden");
    }
  }
}

function renderSubjectWiseScorecard(resData) {
  const detailsEl = document.getElementById("scorecard-candidate-details");
  const tbodyEl = document.getElementById("scorecard-subject-tbody");
  const tfootEl = document.getElementById("scorecard-subject-tfoot");
  const summaryEl = document.getElementById("scorecard-final-summary");
  const dateEl = document.getElementById("scorecard-declaration-date");

  const wm = document.getElementById("cert-watermark-logo");
  if (wm && resData.logoUrl && isSafeImageSrc(resData.logoUrl)) {
    wm.style.display = "";
    wm.src = resData.logoUrl;
  }

  const maxMarks = Number(resData.totalMarks || resData.totalQuestions || getConfiguredQuestionLimit() || 30);
  const scoreVal = Number(resData.score ?? 0);
  const pctVal =
    resData.percentage !== undefined && resData.percentage !== null
      ? Number(resData.percentage)
      : maxMarks > 0
      ? Number(((scoreVal / maxMarks) * 100).toFixed(2))
      : 0;

  const streamLabel = resData.stream ? ` (${escapeHtml(formatTitleCase(resData.stream))})` : "";
  const formattedCandidateName = formatTitleCase(resData.studentName || "") || "-";

  if (detailsEl) {
    detailsEl.innerHTML = `
      <table style="width:100%; border-collapse:collapse; font-size:12px;">
        <tr>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; background:#f8fafc; font-weight:700; width:26%;">Candidate Name</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; font-weight:700;">${escapeHtml(formattedCandidateName)}</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; background:#f8fafc; font-weight:700; width:24%;">Roll Number</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1;">${escapeHtml(resData.rollNumber || "-")}</td>
        </tr>
        <tr>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; background:#f8fafc; font-weight:700;">Class &amp; Stream</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1;">Class ${escapeHtml(resData.studentClass || "-")}${streamLabel}</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; background:#f8fafc; font-weight:700;">School Code</td>
          <td style="padding:6px 8px; border:1px solid #cbd5e1;">${escapeHtml(resData.orgCode || "-")}</td>
        </tr>
        <tr>
          <td style="padding:6px 8px; border:1px solid #cbd5e1; background:#f8fafc; font-weight:700;">School Name</td>
          <td colspan="3" style="padding:6px 8px; border:1px solid #cbd5e1;">${escapeHtml(resData.schoolName || resData.orgCode || "-")}</td>
        </tr>
      </table>
    `;
  }

  const localMeta = readLocalPhotoMeta(resData.orgCode, resData.rollNumber);
  const serverPhoto = resData.photoUrl || resData.studentPhoto || "";
  const serverChanges = Number(resData.photoChangeCount ?? resData.photoChanges ?? 0);

  photoChangeCount = Math.max(0, Math.min(MAX_PHOTO_CHANGES, Math.max(serverChanges, localMeta.changes)));
  uploadedPassportPhotoDataUrl = (isSafeImageSrc(serverPhoto) && serverPhoto) || localMeta.photo || "";

  if (uploadedPassportPhotoDataUrl) {
    writeLocalPhotoMeta(resData.orgCode, resData.rollNumber, uploadedPassportPhotoDataUrl, photoChangeCount);
  }
  syncPhotoUploadUI();

  const rawBreakdown = Array.isArray(resData.subjectBreakdown)
    ? resData.subjectBreakdown
    : resData.subjectBreakdown && typeof resData.subjectBreakdown === "object"
    ? Object.entries(resData.subjectBreakdown).map(([subject, stats]) => ({ subject, ...(stats || {}) }))
    : [];

  const breakdown = [...rawBreakdown].sort((a, b) => {
    const subA = normalizeSubjectLabel(a.subject || a.name || "Subject");
    const subB = normalizeSubjectLabel(b.subject || b.name || "Subject");
    const prioA = getSubjectSortPriority(subA);
    const prioB = getSubjectSortPriority(subB);
    return prioA !== prioB ? prioA - prioB : subA.localeCompare(subB);
  });

  let sumObtained = 0;
  let sumMax = 0;

  if (tbodyEl) {
    if (breakdown.length) {
      tbodyEl.innerHTML = breakdown
        .map(row => {
          const subName = normalizeSubjectLabel(row.subject || row.name || "Subject");
          const obtained = Number(row.obtainedMarks ?? row.score ?? row.marks ?? 0);
          const rowMax = Number(row.maxMarks ?? row.totalMarks ?? row.totalQuestions ?? row.questions ?? 0);
          const rankRaw = row.subjectRank ?? row.rank ?? row.classSubjectRank ?? "";
          sumObtained += obtained;
          sumMax += rowMax;

          return `
            <tr>
              <td class="col-left" style="font-weight:700;">${escapeHtml(subName)}</td>
              <td>${escapeHtml(rowMax)}</td>
              <td style="font-weight:800;">${escapeHtml(obtained)}</td>
              <td>${escapeHtml(numberToWords(obtained))}</td>
              <td style="font-weight:800;">${escapeHtml(rankRaw ? formatOrdinalRank(rankRaw) : "-")}</td>
            </tr>
          `;
        })
        .join("");
    } else {
      sumObtained = scoreVal;
      sumMax = maxMarks;
      tbodyEl.innerHTML = `
        <tr>
          <td class="col-left" style="font-weight:700;">Overall Examination</td>
          <td>${escapeHtml(sumMax)}</td>
          <td style="font-weight:800;">${escapeHtml(sumObtained)}</td>
          <td>${escapeHtml(numberToWords(sumObtained))}</td>
          <td style="font-weight:800;">${escapeHtml(resData.rank ? formatOrdinalRank(resData.rank) : "-")}</td>
        </tr>
      `;
    }
  }

  const footObtained = breakdown.length ? sumObtained : scoreVal;
  const footMax = breakdown.length && sumMax > 0 ? sumMax : maxMarks;
  const overallRank = resData.overallRank ?? resData.rank ?? "";

  if (tfootEl) {
    tfootEl.innerHTML = `
      <tr style="background:#e2e8f0; font-weight:800; color:#0f172a;">
        <td class="col-left">GRAND TOTAL</td>
        <td>${escapeHtml(footMax)}</td>
        <td>${escapeHtml(footObtained)}</td>
        <td>${escapeHtml(numberToWords(footObtained))}</td>
        <td>${escapeHtml(overallRank ? formatOrdinalRank(overallRank) : "-")}</td>
      </tr>
    `;
  }

  if (summaryEl) {
    summaryEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; border-bottom:1px solid #cbd5e1; padding-bottom:8px; margin-bottom:8px; font-size:14px; font-weight:800;">
        <span>Total Marks Obtained: ${escapeHtml(scoreVal)} / ${escapeHtml(maxMarks)}</span>
        <span style="background:#0f172a; color:#facc15; padding:5px 12px; border-radius:4px;">PERCENTAGE: ${escapeHtml(pctVal)}%</span>
      </div>
      <div style="font-size:12.5px; font-weight:700; color:#1e293b;">
        Marks Obtained in Words: ${escapeHtml(numberToWords(scoreVal))}
      </div>
    `;
  }

  if (dateEl) {
    const declDate = resData.resultDeclarationDate || portalConfigData.resultDeclarationDate || "29 December 2026";
    dateEl.textContent = `Result Declaration Date: ${declDate}`;
  }
}

function logCertificateDownload(resData, amountPaid, mode, utrRef, photoData) {
  fetch(`${SERVER_URL}/api/certificate/log`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      studentId: resData?.studentId || resData?.id || "",
      studentName: resData?.studentName || "",
      rollNumber: resData?.rollNumber || "",
      orgCode: resData?.orgCode || "",
      mode,
      amount: Number(amountPaid) || 0,
      utrNumber: utrRef || "",
      photoData: photoData || "",
      photoChangeCount: photoChangeCount
    })
  }).catch(() => {});
}

window.printStudentScorecard = function () {
  const sheet = document.getElementById("official-scorecard-sheet");
  if (!sheet || !lastResultPayload) return;

  const activePhoto = uploadedPassportPhotoDataUrl || lastResultPayload?.photoUrl || "";
  if (!activePhoto || !isSafeImageSrc(activePhoto)) {
    alert("⚠️ Certificate print/download karne se pehle apni passport size photo upload karein.");
    return;
  }

  let amountPaid = 0;
  let mode = "FREE";
  let utrRef = "";

  if (isCertificateFeeEnabled()) {
    const fee = getCertificateFeeAmount();
    if (fee > 0) {
      utrRef = (prompt(`Certificate print fee ₹${fee} hai. UTR / Payment Ref enter karein:`) || "").trim();
      if (utrRef.length < 4) {
        alert("⚠️ Valid UTR / payment reference ke bina paid certificate print nahi hoga.");
        return;
      }
      amountPaid = fee;
      mode = "PAID";
    }
  }

  writeLocalPhotoMeta(lastResultPayload.orgCode, lastResultPayload.rollNumber, activePhoto, photoChangeCount);
  syncPhotoUploadUI();
  logCertificateDownload(lastResultPayload, amountPaid, mode, utrRef, activePhoto);
  window.print();
};

function showResultError(msg) {
  const scorecardBox = document.getElementById("student-scorecard-box");
  const officialSheet = document.getElementById("official-scorecard-sheet");
  if (!scorecardBox) return;
  scorecardBox.classList.remove("hidden");
  officialSheet?.classList.add("hidden");
  let errEl = document.getElementById("result-error-msg");
  if (!errEl) {
    errEl = document.createElement("p");
    errEl.id = "result-error-msg";
    errEl.style.cssText = "color:#dc2626; text-align:center; padding:18px; font-weight:700;";
    scorecardBox.prepend(errEl);
  }
  errEl.classList.remove("hidden");
  errEl.textContent = `❌ ${msg}`;
}

window.fetchStudentResult = function () {
  const orgCode = (document.getElementById("res-org-code")?.value || "").trim().toUpperCase();
  const roll = (document.getElementById("res-roll")?.value || "").trim();
  if (!orgCode || !roll) {
    alert("Enter School Code and Roll No.");
    return;
  }

  fetch(`${SERVER_URL}/api/student/result`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgCode, rollNumber: roll })
  })
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success" && data.result) {
        lastResultPayload = data.result;
        document.getElementById("result-error-msg")?.classList.add("hidden");
        document.getElementById("student-scorecard-box")?.classList.remove("hidden");
        document.getElementById("official-scorecard-sheet")?.classList.remove("hidden");
        renderSubjectWiseScorecard(data.result);
      } else {
        showResultError(data?.message || "Result not found");
      }
    })
    .catch(() => showResultError("Network error while fetching result."));
};

window.verifyStudentLoginAndStartExam = function () {
  const orgCode = (document.getElementById("login-org-code")?.value || "").trim().toUpperCase();
  const password = (document.getElementById("login-password")?.value || "").trim();
  if (!orgCode || !password) {
    alert("⚠️ Enter School Organizer Code and Password.");
    return;
  }

  const extractedRoll = (password.match(/(\d+)$/) || [])[1] || "";

  fetch(`${SERVER_URL}/api/student/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgCode, rollNumber: extractedRoll, password })
  })
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success") {
        studentSessionData = data.student;

        if (studentSessionData?.examMode && String(studentSessionData.examMode).toLowerCase() === "offline") {
          alert("❌ Access Denied: Your school has selected OFFLINE mode for examinations.");
          return;
        }

        const scheduledDate = normalizeExamDateStr(studentSessionData);
        const todayIST = getTodayISTDateStr();
        if (scheduledDate && scheduledDate !== todayIST) {
          alert(`❌ Aaj exam scheduled nahi hai. Scheduled Date: ${scheduledDate} (Aaj IST: ${todayIST})`);
          return;
        }

        updateExamMetaDisplays();
        document.getElementById("student-auth-box")?.classList.add("hidden");
        document.getElementById("exam-instructions-modal")?.classList.remove("hidden");
      } else {
        alert("❌ Login Failed: " + (data?.message || "Invalid credentials"));
      }
    })
    .catch(() => alert("❌ Network error while logging in."));
};

window.proceedToActualExamPaper = function () {
  if (!document.getElementById("agree-instructions")?.checked) {
    alert("⚠️ Please check the box to confirm exam rules.");
    return;
  }
  isAutoSubmittingExam = false;
  isSubmittingExam = false;
  document.getElementById("exam-instructions-modal")?.classList.add("hidden");
  document.getElementById("active-exam-container")?.classList.remove("hidden");

  const clsText = studentSessionData?.studentClass ? `Class ${studentSessionData.studentClass}` : "";
  const streamText = studentSessionData?.stream ? ` (${studentSessionData.stream})` : "";
  const displayName = formatTitleCase(studentSessionData?.studentName || "");
  const infoEl = document.getElementById("exam-student-info");
  if (infoEl) infoEl.textContent = `Student: ${displayName} | ${clsText}${streamText}`;

  loadExamQuestionsForClass();
  startExamTimer(getExamDurationMinutes() * 60);
};

function loadExamQuestionsForClass() {
  const limitCount = getConfiguredQuestionLimit();
  const params = new URLSearchParams();
  if (studentSessionData?.studentClass) params.set("studentClass", studentSessionData.studentClass);
  if (studentSessionData?.stream) params.set("stream", studentSessionData.stream);

  fetch(`${SERVER_URL}/api/student/questions${params.toString() ? `?${params.toString()}` : ""}`, {
    headers: studentSessionData?.sessionToken ? { "X-Student-Token": studentSessionData.sessionToken } : {}
  })
    .then(res => res.json())
    .then(data => {
      const qContainer = document.getElementById("exam-questions-list");
      if (!qContainer) return;
      if (data && data.status === "success" && Array.isArray(data.questions)) {
        const clsNum = extractClassNumber(studentSessionData?.studentClass);
        const streamRaw = String(studentSessionData?.stream || "").toLowerCase();
        const filtered = data.questions.filter(q => {
          const qCls = extractClassNumber(q.classGroup || q.studentClass || q.class || "");
          if (clsNum >= 1 && clsNum <= 10) return qCls === clsNum;
          const qSub = normalizeSubjectLabel(q.subject || "").toLowerCase();
          const pool = streamRaw.includes("bio") ? SENIOR_BIO_SUBJECTS : SENIOR_MATHS_SUBJECTS;
          return qCls === clsNum || pool.map(x => x.toLowerCase()).includes(qSub);
        });
        currentExamQuestions = filtered.slice(0, limitCount);
        updateExamMetaDisplays(currentExamQuestions.length);

        qContainer.innerHTML = currentExamQuestions
          .map((q, idx) => {
            const cleanQuestionText = String(q.questionText || q.question || "").replace(/^\[[^\]]+\]\s*/g, "");
            return `
              <div style="background:#ffffff; border:1px solid #cbd5e1; padding:14px; border-radius:8px; margin-bottom:12px; color:#0f172a;">
                <p style="font-weight:700; margin-bottom:8px; color:#1e3a8a;">Q${idx + 1}. ${escapeHtml(cleanQuestionText)}</p>
                <label><input type="radio" name="q_${escapeHtml(q.id)}" value="A"> A) ${escapeHtml(q.optionA)}</label><br>
                <label><input type="radio" name="q_${escapeHtml(q.id)}" value="B"> B) ${escapeHtml(q.optionB)}</label><br>
                <label><input type="radio" name="q_${escapeHtml(q.id)}" value="C"> C) ${escapeHtml(q.optionC)}</label><br>
                <label><input type="radio" name="q_${escapeHtml(q.id)}" value="D"> D) ${escapeHtml(q.optionD)}</label>
              </div>
            `;
          })
          .join("");
      }
    })
    .catch(() => {});
}

function startExamTimer(durationSeconds) {
  if (examTimerInterval) clearInterval(examTimerInterval);
  let timer = durationSeconds;
  const display = document.getElementById("exam-timer-display");
  const render = sec => {
    const m = Math.floor(Math.max(0, sec) / 60);
    const s = Math.max(0, sec) % 60;
    if (display) display.textContent = `⏱️ Time Left: ${m}:${s < 10 ? "0" : ""}${s}`;
  };
  render(timer);
  examTimerInterval = setInterval(() => {
    timer--;
    render(timer);
    if (timer <= 0) {
      clearInterval(examTimerInterval);
      if (!isAutoSubmittingExam && !isSubmittingExam) {
        isAutoSubmittingExam = true;
        window.submitExamAnswers(true);
      }
    }
  }, 1000);
}

window.submitExamAnswers = function (isAutoSubmit = false) {
  if (isSubmittingExam) return;
  if (!isAutoSubmit && !confirm("Are you sure you want to submit your exam answers?")) return;
  if (examTimerInterval) clearInterval(examTimerInterval);
  isSubmittingExam = true;

  const answers = {};
  currentExamQuestions.forEach(q => {
    const sel = document.querySelector(`input[name="q_${q.id}"]:checked`);
    answers[q.id] = sel ? sel.value : "";
  });

  fetch(`${SERVER_URL}/api/student/submit_exam`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(studentSessionData?.sessionToken ? { "X-Student-Token": studentSessionData.sessionToken } : {})
    },
    body: JSON.stringify({
      studentId: studentSessionData?.studentId,
      sessionToken: studentSessionData?.sessionToken || "",
      answers,
      totalQuestions: currentExamQuestions.length || getConfiguredQuestionLimit(),
      autoSubmitted: !!isAutoSubmit
    })
  })
    .then(res => res.json())
    .then(data => {
      if (data && data.status === "success") {
        alert("✅ Exam Submitted Successfully!");
        location.reload();
      } else {
        isSubmittingExam = false;
        isAutoSubmittingExam = false;
        alert("❌ " + (data?.message || "Failed to submit exam"));
      }
    })
    .catch(() => {
      isSubmittingExam = false;
      isAutoSubmittingExam = false;
      alert("❌ Network error while submitting exam.");
    });
};
