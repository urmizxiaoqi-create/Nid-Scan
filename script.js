document.addEventListener('DOMContentLoaded', () => {
  const video = document.getElementById('video');
  const previewImg = document.getElementById('previewImg');
  const camPlaceholder = document.getElementById('camPlaceholder');
  const canvas = document.getElementById('workCanvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const statusEl = document.getElementById('scanStatus');
  const speedEl = document.getElementById('scanSpeed');
  const rawOut = document.getElementById('rawTextOutput');

  let stream = null;
  let videoTrack = null;
  let torchOn = false;
  let isScanning = false;
  let ocrWorker = null;
  let toastTimer = null;

  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
  }

  async function getOcrWorker() {
    if (ocrWorker) return ocrWorker;
    statusEl.textContent = '⏳ Loading Bangla + English OCR...';
    ocrWorker = await Tesseract.createWorker('ben+eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          const pct = Math.round((m.progress || 0) * 100);
          statusEl.textContent = `⚡ Scanning NID... ${pct}%`;
        }
      }
    });
    return ocrWorker;
  }

  function prepareOptimizedImage(sourceEl) {
    const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || 1000;
    const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || 650;

    const maxW = 1100;
    const scale = srcW > maxW ? maxW / srcW : 1;
    const w = Math.round(srcW * scale);
    const h = Math.round(srcH * scale);

    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(sourceEl, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const contrast = 1.28;
    const intercept = 128 * (1 - contrast);

    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      let val = gray * contrast + intercept;
      val = val < 0 ? 0 : val > 255 ? 255 : val;
      d[i] = d[i + 1] = d[i + 2] = val;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  function bnToEnDigits(str) {
    const map = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
    return str.replace(/[০-৯]/g, (m) => map[m]);
  }

  function parseFrontText(rawText) {
    const lines = rawText
      .split('\n')
      .map((l) => l.replace(/[|_~`]/g, '').trim())
      .filter((l) => l.length > 1);

    let nameBn = '';
    let nameEn = '';
    let fatherBn = '';
    let fatherEn = '';
    let motherBn = '';
    let motherEn = '';
    let dob = '';
    let nid = '';

    const normalizedDigits = bnToEnDigits(rawText).replace(/[^\d\s]/g, ' ');
    const nidMatch = normalizedDigits.match(/\b(\d{17}|\d{13}|\d{10})\b/) ||
                     bnToEnDigits(rawText).replace(/\s+/g, '').match(/(\d{17}|\d{13}|\d{10})/);
    if (nidMatch) nid = nidMatch[1];

    const dobMatch = bnToEnDigits(rawText).match(/\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})\b/i) ||
                     bnToEnDigits(rawText).match(/\b(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})\b/);
    if (dobMatch) dob = dobMatch[1];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const nextLine = lines[i + 1] || '';

      if (/নাম\s*[:ঃ-]?/i.test(line) && !/পিতা|মাতা/.test(line)) {
        const inline = line.replace(/.*নাম\s*[:ঃ-]?\s*/i, '').trim();
        nameBn = inline.length > 2 ? inline : nextLine;
      }
      if (/^Name\s*[:ঃ-]?/i.test(line)) {
        const inline = line.replace(/^Name\s*[:ঃ-]?\s*/i, '').trim();
        nameEn = inline.length > 2 ? inline : nextLine;
      }
      if (/পিতা\s*[:ঃ-]?/.test(line)) {
        const inline = line.replace(/.*পিতা\s*[:ঃ-]?\s*/, '').trim();
        fatherBn = inline.length > 2 ? inline : nextLine;
      }
      if (/Father(?:'s)?\s*(?:Name)?\s*[:ঃ-]?/i.test(line)) {
        const inline = line.replace(/.*Father(?:'s)?\s*(?:Name)?\s*[:ঃ-]?\s*/i, '').trim();
        fatherEn = inline.length > 2 ? inline : nextLine;
      }
      if (/মাতা\s*[:ঃ-]?/.test(line)) {
        const inline = line.replace(/.*মাতা\s*[:ঃ-]?\s*/, '').trim();
        motherBn = inline.length > 2 ? inline : nextLine;
      }
      if (/Mother(?:'s)?\s*(?:Name)?\s*[:ঃ-]?/i.test(line)) {
        const inline = line.replace(/.*Mother(?:'s)?\s*(?:Name)?\s*[:ঃ-]?\s*/i, '').trim();
        motherEn = inline.length > 2 ? inline : nextLine;
      }
    }

    if (!nameEn) {
      const capsLines = lines.filter((l) => /^[A-Z.\s]{5,}$/.test(l) && !/GOVERNMENT|REPUBLIC|BANGLADESH|NATIONAL|CARD|DATE|BIRTH/.test(l));
      if (capsLines[0]) nameEn = capsLines[0];
      if (!fatherEn && capsLines[1]) fatherEn = capsLines[1];
      if (!motherEn && capsLines[2]) motherEn = capsLines[2];
    }

    if (nameBn) document.getElementById('fNameBn').value = nameBn;
    if (nameEn) document.getElementById('fNameEn').value = nameEn;
    if (nid) document.getElementById('fNid').value = nid;
    if (dob) document.getElementById('fDob').value = dob;
    if (fatherBn) document.getElementById('fFatherBn').value = fatherBn;
    if (fatherEn) document.getElementById('fFatherEn').value = fatherEn;
    if (motherBn) document.getElementById('fMotherBn').value = motherBn;
    if (motherEn) document.getElementById('fMotherEn').value = motherEn;
  }

  function parseBackText(rawText) {
    const cleanText = rawText.replace(/[|_~`]/g, '').trim();
    const lines = cleanText.split('\n').map((l) => l.trim()).filter(Boolean);

    let unionWard = '';
    const uwMatch = cleanText.match(/(?:ইউনিয়ন|ওয়ার্ড|Ward|Union)\s*(?:নং|No)?\s*[:ঃ\-]?\s*([^\n,।]+)/i);
    if (uwMatch) unionWard = uwMatch[0].trim();

    let addressLines = [];
    let capture = false;
    for (const line of lines) {
      if (/ঠিকানা|বাসা|হোল্ডিং|গ্রাম|রাস্তা|ডাকঘর|উপজেলা|জেলা/.test(line)) {
        capture = true;
      }
      if (capture && !/প্রদানকারী|কর্তৃপক্ষ|স্বাক্ষর|মেয়াদ|Blood|প্রদানের তারিখ/i.test(line)) {
        addressLines.push(line.replace(/^ঠিকানা\s*[:ঃ-]?\s*/, ''));
      }
    }

    const fullAddress = addressLines.length > 0 ? addressLines.join(', ') : lines.slice(0, 4).join(', ');
    if (unionWard) document.getElementById('fUnionWard').value = unionWard;
    if (fullAddress) document.getElementById('fLocation').value = fullAddress;
  }

  async function performRealScan(side, sourceEl) {
    if (isScanning) return;
    if (!sourceEl || (!sourceEl.src && !sourceEl.srcObject)) {
      showToast('আগে Camera চালু করুন বা ছবি Upload দিন');
      return;
    }

    isScanning = true;
    const t0 = performance.now();

    try {
      const optimizedDataUrl = prepareOptimizedImage(sourceEl);
      previewImg.src = optimizedDataUrl;
      previewImg.style.display = 'block';
      video.style.display = 'none';
      camPlaceholder.style.display = 'none';

      const worker = await getOcrWorker();
      const { data: { text } } = await worker.recognize(optimizedDataUrl);

      rawOut.textContent = text || 'কোনো লেখা পাওয়া যায়নি। আরও পরিষ্কার ছবি দিন।';

      if (side === 'front') {
        parseFrontText(text);
        statusEl.textContent = '✔ Front NID Scanned!';
      } else {
        parseBackText(text);
        statusEl.textContent = '✔ Back Address & Ward Scanned!';
      }

      const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
      speedEl.textContent = `${elapsed}s`;
      showToast(`✔ Scan Complete (${elapsed}s)`);
    } catch (err) {
      console.error(err);
      statusEl.textContent = '⚠ Scan Error — ভালো আলোতে আবার চেষ্টা করুন';
      showToast('Scan ব্যর্থ হয়েছে, পরিষ্কার ছবি দিন');
    } finally {
      isScanning = false;
    }
  }

  document.getElementById('btnStartCam').addEventListener('click', async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('এই ব্রাউজারে ক্যামেরা সাপোর্ট নেই, Upload ব্যবহার করুন');
      return;
    }
    try {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      video.srcObject = stream;
      video.style.display = 'block';
      previewImg.style.display = 'none';
      camPlaceholder.style.display = 'none';
      await video.play();

      videoTrack = stream.getVideoTracks()[0] || null;
      torchOn = false;
      const torchBtn = document.getElementById('btnTorch');
      torchBtn.textContent = '🔦 Flash: OFF';
      torchBtn.classList.remove('active');

      statusEl.textContent = '● Camera Active — কার্ড ফ্রেমে ধরে Scan চাপুন';
      getOcrWorker();
    } catch (err) {
      statusEl.textContent = '⚠ Camera blocked — Chrome-এ খুলুন বা Upload দিন';
      showToast('Camera Permission Allow দিন');
    }
  });

  document.getElementById('btnTorch').addEventListener('click', async () => {
    if (!videoTrack) {
      showToast('আগে Start Camera চাপুন');
      return;
    }
    try {
      const caps = typeof videoTrack.getCapabilities === 'function' ? videoTrack.getCapabilities() : {};
      if (!caps.torch) {
        showToast('এই ফোনে Flash সাপোর্ট নেই');
        return;
      }
      torchOn = !torchOn;
      await videoTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
      const btn = document.getElementById('btnTorch');
      btn.textContent = torchOn ? '🔦 Flash: ON' : '🔦 Flash: OFF';
      btn.classList.toggle('active', torchOn);
    } catch (e) {
      showToast('Flash অন করা যায়নি');
    }
  });

  document.getElementById('btnScanFront').addEventListener('click', () => {
    const src = video.style.display !== 'none' && video.srcObject ? video : previewImg;
    performRealScan('front', src);
  });

  document.getElementById('btnScanBack').addEventListener('click', () => {
    const src = video.style.display !== 'none' && video.srcObject ? video : previewImg;
    performRealScan('back', src);
  });

  function setupUploader(inputId, side) {
    document.getElementById(inputId).addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        previewImg.onload = () => {
          if (stream) {
            stream.getTracks().forEach((t) => t.stop());
            stream = null;
            videoTrack = null;
          }
          performRealScan(side, previewImg);
        };
        previewImg.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  setupUploader('uploadFront', 'front');
  setupUploader('uploadBack', 'back');

  async function copyText(text, msg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        showToast(msg);
        return;
      }
    } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(msg);
  }

  document.querySelectorAll('.mini-copy').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.getAttribute('data-target'));
      const val = target ? target.value.trim() : '';
      if (!val) {
        showToast('ফিল্ডটি খালি আছে');
        return;
      }
      copyText(val, 'Copied!');
    });
  });

  // Copy All — each non-empty value on its own separate line (no labels)
  document.getElementById('btnCopyAll').addEventListener('click', async () => {
    const fieldIds = [
      'fNameBn',
      'fNameEn',
      'fNid',
      'fDob',
      'fFatherBn',
      'fFatherEn',
      'fMotherBn',
      'fMotherEn',
      'fUnionWard',
      'fLocation'
    ];

    const values = fieldIds
      .map((id) => {
        const el = document.getElementById(id);
        return el ? el.value.trim() : '';
      })
      .filter((val) => val.length > 0);

    if (values.length === 0) {
      showToast('কপি করার মতো কোনো তথ্য নেই');
      return;
    }

    await copyText(values.join('\n'), `📋 ${values.length}টি তথ্য আলাদা লাইনে কপি হয়েছে!`);
  });

  document.getElementById('btnClear').addEventListener('click', () => {
    ['fNameBn', 'fNameEn', 'fNid', 'fDob', 'fFatherBn', 'fFatherEn', 'fMotherBn', 'fMotherEn', 'fUnionWard', 'fLocation']
      .forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
    rawOut.textContent = 'এখনো স্ক্যান করা হয়নি...';
    previewImg.style.display = 'none';
    if (!stream) camPlaceholder.style.display = 'block';
    statusEl.textContent = '● Cleared — Ready';
    speedEl.textContent = '0.00s';
    showToast('Cleared!');
  });

  setTimeout(() => {
    getOcrWorker().then(() => {
      if (!isScanning) statusEl.textContent = '● OCR Ready — Fast Scan Enabled';
    }).catch(() => {});
  }, 1000);
});
