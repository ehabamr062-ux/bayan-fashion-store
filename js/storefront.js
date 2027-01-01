/**
 * =========================================================================
 * BAYAN FASHION STORE — MULTI-TENANT STOREFRONT ENGINE (Firebase Firestore)
 * =========================================================================
 * - يقرأ كود المحل الفعلي عبر getActiveShopId() (?shop=SHOP_...)
 * - يعزل كافة البيانات تحت shops/{shopId}/(settings|products|coupons|orders)
 * - يرسل الطلبات بنفس هيكل BAYAN_POS_FASHION/js/online_orders.js
 * - خالٍ تماماً من أي بيانات تجريبية أو براندات ثابتة
 * =========================================================================
 */

(function (window) {
  'use strict';

  // مفيش مناطق شحن افتراضية: قائمة الشحن للزبون هي فقط المناطق/المحافظات والأحياء
  // اللي صاحب المحل ضافها بنفسه في لوحة التحكم (مثال: القليوبية - بنها)، بأسمائها وأسعارها كما هي.
  const DEFAULT_SHIPPING_RATES = [];


  // كلمة «لجميع المحافظات» متشالة من واجهة المتجر: صاحب المحل بيضيف من اللوحة
  // المحافظات والأحياء اللي بيشحن لها بس، فمفيش ادعاء تغطية كاملة.
  function stripAllGovernoratesClaim(text) {
    return String(text || '')
      .replace(/\s*(?:و)?(?:شحن|توصيل)(?:\s+سريع|\s+مجاني)?\s+لجميع\s+محافظات\s+مصر/g, '')
      .replace(/\s*(?:و)?(?:شحن|توصيل)(?:\s+سريع|\s+مجاني)?\s+لجميع\s+المحافظات/g, '')
      .replace(/\s*لجميع\s+محافظات\s+مصر/g, '')
      .replace(/\s*لجميع\s+المحافظات/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/^\s*[•،.]\s*/, '')
      .replace(/\s+([،.])/g, '$1')
      .trim();
  }

  const STATUS_MAP = {
    new: { label: 'جديد — قيد المراجعة', idx: 0, cls: 'bg-amber-100 text-amber-800' },
    pending: { label: 'جديد — قيد المراجعة', idx: 0, cls: 'bg-amber-100 text-amber-800' },
    processing: { label: 'قيد التجهيز', idx: 1, cls: 'bg-sky-100 text-sky-800' },
    confirmed: { label: 'تم التأكيد والتجهيز', idx: 1, cls: 'bg-emerald-100 text-emerald-800' },
    shipped: { label: 'تم الشحن مع المندوب', idx: 2, cls: 'bg-violet-100 text-violet-800' },
    delivered: { label: 'تم التسليم بنجاح', idx: 3, cls: 'bg-emerald-100 text-emerald-800' },
    cancelled: { label: 'ملغي', idx: -1, cls: 'bg-rose-100 text-rose-800' }
  };

  const state = {
    shopId: 'SHOP_DEMO',
    settings: {
      storeName: 'المتجر الإلكتروني',
      tagline: 'أزياء عصرية',
      announcement: 'معاينة قبل الاستلام • الدفع عند الاستلام',
      accentColor: '#e11d48',
      logoUrl: '',
      whatsappNumber: '',
      vodafoneCashNumber: '',
      instapayAddress: '',
      freeShippingThreshold: 1500,
      heroBadge: '',
      heroTitle: '',
      heroSubtitle: '',
      showTrustBadges: true,
      trustBadges: [],
      facebookUrl: '',
      instagramUrl: '',
      tiktokUrl: '',
      whatsappChannelUrl: '',
      showStockCountToCustomers: true
    },
    visibility: {
      productsMode: 'all',
      sizesMode: 'all',
      colorsMode: 'all',
      showStockCounts: true,
      showCardVariants: true,
      catalogVersion: 0
    },
    shippingRates: [...DEFAULT_SHIPPING_RATES],
    products: [],
    _searchIndex: new Map(),
    _searchTimer: null,
    testimonials: [],
    activeTestimonialsTab: 'text',
    customerProfile: null,
    productsLoaded: false,
    coupons: [],
    cart: [],
    wishlist: [],
    activeCategory: 'الكل',
    searchQuery: '',
    productFilters: { size: '', color: '', priceMin: '', priceMax: '' },
    sortBy: 'featured',
    currentProduct: null,
    pdSelectedColor: '',
    pdSelectedSize: '',
    pdSelectedTier: 1,
    pdActiveTab: 'desc',
    pdAppliedCoupon: null,
    ccAppliedCoupon: null,
    submittingOrder: false
  };

  /* =========================================================================
   * 1. HELPERS & UI UTILITIES
   * ========================================================================= */
  function escapeHTML(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatEGP(num) {
    const n = Number(num || 0);
    return `${n.toLocaleString('en-US')} ج.م`;
  }

  async function generateNextOrderId() {
    try {
      const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
      const rawFs = typeof getRawBayanDb === 'function' ? getRawBayanDb() : (window.firebase && firebase.firestore ? firebase.firestore() : null);
      if (db && rawFs && typeof rawFs.runTransaction === 'function') {
        const counterRef = db.collection('settings').doc('counters');
        const nextNum = await rawFs.runTransaction(async (tx) => {
          const snap = await tx.get(counterRef);
          const cur = snap.exists ? (parseInt(snap.data().lastOrderNumber, 10) || 0) : 0;
          const next = cur + 1;
          tx.set(counterRef, { lastOrderNumber: next, updatedAt: new Date().toISOString() }, { merge: true });
          return next;
        });
        return String(nextNum);
      }
    } catch (_) { }
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function handleImgError(img, label = '') {
    img.onerror = null;
    const text = (label || state.settings.storeName || 'منتج').slice(0, 18);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 500 500">
      <rect width="500" height="500" fill="#f1f5f9"/>
      <circle cx="250" cy="215" r="54" fill="#e2e8f0"/>
      <text x="50%" y="62%" dominant-baseline="middle" text-anchor="middle" fill="#64748b" font-family="Cairo,sans-serif" font-size="22" font-weight="700">${escapeHTML(text)}</text>
    </svg>`;
    img.src = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  }

  function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const colors = {
      success: 'bg-slate-900 text-white border-emerald-500',
      error: 'bg-rose-600 text-white border-rose-300',
      info: 'bg-slate-800 text-white border-sky-400'
    };
    const icons = {
      success: 'fa-circle-check text-emerald-400',
      error: 'fa-circle-exclamation text-white',
      info: 'fa-circle-info text-sky-400'
    };
    const toast = document.createElement('div');
    toast.className = `pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-xl border-r-4 text-xs sm:text-sm font-bold animate-slideUp ${colors[type] || colors.success}`;
    toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.success} text-base"></i><span class="flex-1">${escapeHTML(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s';
      setTimeout(() => toast.remove(), 260);
    }, 3200);
  }

  let confirmResolver = null;
  function showConfirm(title, message) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = message;
    document.getElementById('confirm-modal').classList.remove('hidden');
    return new Promise((resolve) => { confirmResolver = resolve; });
  }

  function resolveConfirm(result) {
    document.getElementById('confirm-modal').classList.add('hidden');
    if (confirmResolver) {
      confirmResolver(result);
      confirmResolver = null;
    }
  }

  function copyText(text, successMsg = 'تم النسخ') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(successMsg, 'success');
    } catch (_) {
      showToast('تعذر النسخ التلقائي', 'error');
    }
  }

  function isValidEgyptPhone(phone) {
    return /^01[0125][0-9]{8}$/.test(String(phone || '').trim());
  }

  function validateEgyptPhoneInput(input, hintId) {
    input.value = input.value.replace(/[^0-9]/g, '').slice(0, 11);
    const hint = document.getElementById(hintId);
    if (!hint) return;
    if (!input.value) {
      hint.classList.add('hidden');
      return;
    }
    hint.classList.remove('hidden');
    if (isValidEgyptPhone(input.value)) {
      hint.className = 'text-[11px] mt-0.5 font-bold text-emerald-600';
      hint.innerHTML = '<i class="fa-solid fa-check ml-1"></i>رقم مصري صحيح';
    } else {
      hint.className = 'text-[11px] mt-0.5 font-bold text-rose-600';
      hint.innerHTML = '<i class="fa-solid fa-circle-info ml-1"></i>أدخل 11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015';
    }
  }

  function renderPaymentHint(selectId, hintId) {
    const sel = document.getElementById(selectId);
    const hint = document.getElementById(hintId);
    if (!sel || !hint) return;
    const val = sel.value;
    if (val === 'فودافون كاش') {
      const num = state.settings.vodafoneCashNumber;
      if (!num) {
        hint.classList.remove('hidden');
        hint.innerHTML = '<div class="text-xs font-bold">سيتم تزويدك برقم محفظة فودافون كاش عند تأكيد الطلب.</div>';
        return;
      }
      hint.classList.remove('hidden');
      hint.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div>
            <strong>التحويل على محفظة فودافون كاش:</strong> <span class="font-mono font-black">${escapeHTML(num)}</span>
            <div class="text-[11px] opacity-80 mt-0.5">أرسل صورة إيصال التحويل على واتساب بعد تأكيد الطلب</div>
          </div>
          <button type="button" onclick="copyText('${escapeHTML(num)}', 'تم نسخ رقم فودافون كاش')" class="px-2.5 py-1 rounded-lg bg-amber-200 hover:bg-amber-300 font-bold text-amber-950 shrink-0">نسخ</button>
        </div>`;
    } else if (val === 'إنستا باي') {
      const ipa = state.settings.instapayAddress;
      if (!ipa) {
        hint.classList.remove('hidden');
        hint.innerHTML = '<div class="text-xs font-bold">سيتم تزويدك بعنوان إنستا باي عند تأكيد الطلب.</div>';
        return;
      }
      hint.classList.remove('hidden');
      hint.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div>
            <strong>عنوان الدفع (InstaPay):</strong> <span class="font-mono font-black">${escapeHTML(ipa)}</span>
            <div class="text-[11px] opacity-80 mt-0.5">التحويل فوري مع أولوية تجهيز الشحنة</div>
          </div>
          <button type="button" onclick="copyText('${escapeHTML(ipa)}', 'تم نسخ عنوان إنستا باي')" class="px-2.5 py-1 rounded-lg bg-amber-200 hover:bg-amber-300 font-bold text-amber-950 shrink-0">نسخ</button>
        </div>`;
    } else if (state.settings.prepaidShippingMode === 'mandatory') {
      // سياسة الشحن مقدماً لازم تبقى صريحة: الشحن بس مقدماً، وقيمة المنتج عند الاستلام
      const govEl = document.getElementById(selectId.replace('-payment', '-gov'));
      const gov = govEl ? resolveShippingChoice(govEl.value) : { selected: false, fee: 0 };
      hint.classList.remove('hidden');
      hint.innerHTML = gov.selected && !gov.shippingTbd && gov.fee > 0
        ? `<div class="text-xs font-bold">💳 مصاريف الشحن <strong>${formatEGP(gov.fee)}</strong> تُسدد مقدماً لتأكيد الطلب، وقيمة المنتجات بس هي اللي تدفعها عند الاستلام.</div>`
        : '<div class="text-xs font-bold">💳 مصاريف الشحن تُسدد مقدماً لتأكيد الطلب، وقيمة المنتجات بس هي اللي تدفعها عند الاستلام. اختر المحافظة / المنطقة عشان تعرف مبلغ الشحن.</div>';
    } else {
      hint.classList.add('hidden');
      hint.innerHTML = '';
    }
  }

  function formatWhatsAppNumber(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('01') && digits.length === 11) digits = '2' + digits;
    else if (digits.startsWith('1') && digits.length === 10) digits = '20' + digits;
    return digits;
  }

  // رابط اجتماعي يظهر بأيقونته بس لو نطاقه فعلاً بتاع المنصة دي
  // (رابط تيليجرام محطوط في خانة تيك توك كان بيفتح تيليجرام بأيقونة تيك توك)
  function isSocialUrlFor(url, hosts) {
    try {
      const u = new URL(String(url || '').trim());
      if (!/^https?:$/.test(u.protocol)) return false;
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      return hosts.some(h => host === h || host.endsWith('.' + h));
    } catch (_) { return false; }
  }

  function normalizeColors(rawColors) {
    if (!Array.isArray(rawColors)) return [];
    const ignored = new Set(['-', 'قياسي', 'أساسي', 'اساسي', 'افتراضي']);
    return rawColors
      .map(c => {
        if (!c) return null;
        if (typeof c === 'string') return { name: c.trim(), hex: '#111827' };
        if (typeof c === 'object' && c.name) return { name: String(c.name).trim(), hex: c.hex || '#111827' };
        return null;
      })
      .filter(c => c && c.name && !ignored.has(c.name.toLowerCase()));
  }

  function normalizeSizes(rawSizes) {
    if (!Array.isArray(rawSizes)) return [];
    const ignored = new Set(['-', 'موحد', 'افتراضي']);
    return rawSizes.map(s => String(s || '').trim()).filter(s => s && !ignored.has(s.toLowerCase()));
  }

  function normalizeImages(doc) {
    if (Array.isArray(doc.images) && doc.images.length) return doc.images.filter(Boolean);
    if (doc.image) return [doc.image];
    if (doc.img) return [doc.img];
    return [];
  }

  function normalizeProduct(docId, data) {
    const stock = Number(data.stock ?? data.stockQty ?? data.qty ?? 0);
    const colors = normalizeColors(data.colors);
    let sizes = normalizeSizes(data.sizes);
    const vs = (data.variantsStock && typeof data.variantsStock === 'object') ? data.variantsStock : null;
    // 🛡️ تنظيف المقاسات الافتراضية القديمة (M/L/XL) إذا كان الصنف في POS بدون مقاسات (موحد|...)
    if (vs && Object.keys(vs).length > 0 && Object.keys(vs).every(k => String(k).startsWith('موحد|') || String(k).startsWith('-|'))) {
      const isLegacyDefault = sizes.length === 3 && sizes[0] === 'M' && sizes[1] === 'L' && sizes[2] === 'XL';
      if (isLegacyDefault) sizes = [];
    }
    // 🛡️ ضمان عدم ضياع أي لون أو مقاس موجود في variantsStock
    if (vs) {
      const colorSet = new Set(colors.map(c => c.name));
      const sizeSet = new Set(sizes);
      const ignoredC = new Set(['-', 'قياسي', 'أساسي', 'اساسي', 'افتراضي', '']);
      const ignoredS = new Set(['-', 'موحد', 'افتراضي', '']);
      Object.keys(vs).forEach(k => {
        const parts = String(k).split('|');
        const sz = String(parts[0] || '').trim();
        const cl = String(parts[1] || '').trim();
        if (sz && !ignoredS.has(sz.toLowerCase()) && !sizeSet.has(sz)) {
          sizeSet.add(sz);
          sizes.push(sz);
        }
        if (cl && !ignoredC.has(cl.toLowerCase()) && !colorSet.has(cl)) {
          colorSet.add(cl);
          colors.push({ name: cl, hex: '#111827' });
        }
      });
    }
    return {
      id: docId,
      pos_id: data.pos_id ?? data.posId ?? '',
      code: data.code ?? '',
      barcode: data.barcode ?? '',
      name: data.name || 'منتج بدون اسم',
      category: data.categoryName || data.category || 'عام',
      description: data.description || '',
      price: Number(data.price || 0),
      oldPrice: Number(data.oldPrice || 0),
      flashSale: Boolean(data.flashSale) && !data.flashFrozen,
      flashPrice: Number(data.flashPrice || 0),
      flashExpire: data.flashExpire || null,
      stock: Number.isFinite(stock) ? stock : 0,
      inStock: data.inStock !== undefined ? Boolean(data.inStock) : stock > 0,
      active: data.active !== false,
      isFrozen: data.isFrozen === true,
      isDeleted: data.isDeleted === true,
      featured: Boolean(data.featured),
      badge: String(data.badge || '').trim(),
      isNew: Boolean(data.isNew),
      enableOffers: data.enableOffers !== false,
      dailySalesLimit: Number(data.dailySalesLimit || 0),
      dailySoldCount: Number(data.dailySoldCount || 0),
      dailySoldDate: data.dailySoldDate || '',
      quantityOffers: Array.isArray(data.quantityOffers) ? data.quantityOffers : [],
      bogoOffer: (data.bogoOffer && typeof data.bogoOffer === 'object') ? data.bogoOffer : null,
      colorImages: (data.colorImages && typeof data.colorImages === 'object') ? data.colorImages : {},
      sizePrices: (data.sizePrices && typeof data.sizePrices === 'object') ? data.sizePrices : (data.sizePricing && typeof data.sizePricing === 'object' ? data.sizePricing : {}),
      colorPrices: (data.colorPrices && typeof data.colorPrices === 'object') ? data.colorPrices : (data.colorPricing && typeof data.colorPricing === 'object' ? data.colorPricing : {}),
      images: normalizeImages(data),
      colors,
      sizes,
      variantsStock: vs,
      reviews: Array.isArray(data.reviews) ? data.reviews : [],
      createdAt: Number(data.createdAt || data.updatedAt || 0)
    };
  }

  /* =========================================================================
   * 2. PERSISTENCE (CART & WISHLIST IN BAYAN IDB)
   * ========================================================================= */
  async function loadLocalState() {
    try {
      if (typeof BayanIDB !== 'undefined') {
        await BayanIDB.open();
        const savedCart = await BayanIDB.getSetting('storefront_cart');
        const savedWish = await BayanIDB.getSetting('storefront_wishlist');
        if (Array.isArray(savedCart)) state.cart = savedCart;
        if (Array.isArray(savedWish)) state.wishlist = savedWish;
      }
    } catch (_) { }
  }

  async function saveCart() {
    try {
      if (typeof BayanIDB !== 'undefined') {
        await BayanIDB.setSetting('storefront_cart', state.cart);
      }
    } catch (_) { }
    updateBadges();
    try {
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onCartUpdated === 'function') {
        window.BayanAbandonedCartTracker.onCartUpdated(state.cart);
      }
    } catch (_) { }
  }

  async function saveWishlist() {
    try {
      if (typeof BayanIDB !== 'undefined') {
        await BayanIDB.setSetting('storefront_wishlist', state.wishlist);
      }
    } catch (_) { }
    updateBadges();
  }

  /* =========================================================================
   * 3. APPLY DYNAMIC BRANDING FROM FIRESTORE SETTINGS
   * ========================================================================= */
  function applyBranding() {
    const s = state.settings;
    const name = (s.storeName || 'المتجر الإلكتروني').trim();
    const initial = name.charAt(0) || 'م';

    document.documentElement.style.setProperty('--brand-color', s.accentColor || '#e11d48');
    document.title = `${name} | المتجر الإلكتروني`;
    try {
      if (window.BayanPWA && typeof window.BayanPWA.setStoreMeta === 'function' && name !== 'المتجر الإلكتروني') {
        window.BayanPWA.setStoreMeta({ name });
      }
    } catch (_) { }

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setText('header-brand-name', name);
    setText('footer-brand-name', name);
    setText('footer-copy-name', name);
    setText('header-brand-tagline', stripAllGovernoratesClaim(s.tagline) || 'أزياء عصرية');
    const annBar = document.getElementById('announcement-bar');
    if (annBar) annBar.style.display = s.announcement ? '' : 'none';
    const annText = document.getElementById('announcement-text');
    const tickerOn = (s.announcementMode || 'ticker') !== 'static';
    if (annBar) {
      annBar.classList.toggle('ticker-mode', tickerOn);
      annBar.style.overflow = tickerOn ? 'hidden' : '';
    }
    if (annText) {
      // أربع نسخ متطابقة عشان الحلقة تكمل من غير ما النص يتقص أو يسيب فراغ حتى على الشاشات العريضة
      annText.style.display = '';
      annText.style.whiteSpace = '';
      annText.style.paddingLeft = '';
      annText.style.animation = '';
      if (tickerOn && s.announcement) {
        const copy = `<span class="ticker-copy">${escapeHTML(s.announcement)}</span>`;
        annText.innerHTML = copy + copy + copy + copy;
      } else {
        annText.textContent = s.announcement || '';
      }
    }
    setText('footer-year', String(new Date().getFullYear()));

    // Dynamic Logo (image if configured, otherwise first letter of storeName)
    const headerLogoWrap = document.getElementById('header-brand-logo-wrap');
    const footerLogoWrap = document.getElementById('footer-brand-logo-wrap');
    if (s.logoUrl) {
      if (headerLogoWrap) headerLogoWrap.innerHTML = `<img src="${escapeHTML(s.logoUrl)}" alt="${escapeHTML(name)}" class="w-full h-full object-cover" />`;
      if (footerLogoWrap) footerLogoWrap.innerHTML = `<img src="${escapeHTML(s.logoUrl)}" alt="${escapeHTML(name)}" class="w-full h-full object-cover" />`;
    } else {
      if (headerLogoWrap) headerLogoWrap.innerHTML = `<span id="header-brand-initial">${escapeHTML(initial)}</span>`;
      if (footerLogoWrap) footerLogoWrap.innerHTML = `<span id="footer-brand-initial">${escapeHTML(initial)}</span>`;
    }

    // Dynamic Hero & Trust Badges from Admin
    setText('hero-badge-text', s.heroBadge || '');
    setText('hero-title', s.heroTitle || '');
    setText('hero-subtitle', s.heroSubtitle || '');
    const trustGrid = document.getElementById('hero-trust-grid');
    if (trustGrid) {
      trustGrid.classList.toggle('hidden', s.showTrustBadges === false);
      if (Array.isArray(s.trustBadges)) {
        // قيمة فاضية من اللوحة ما تمسحش النص الافتراضي وتسيب البطاقة فاضية
        s.trustBadges.forEach((tb, idx) => {
          if (tb && String(tb.title || '').trim()) setText(`trust-${idx + 1}-title`, tb.title);
          if (tb && String(tb.desc || '').trim()) setText(`trust-${idx + 1}-desc`, tb.desc);
        });
      }
    }

    // Dynamic Social Links in Footer
    const socialWrap = document.getElementById('footer-social-links');
    if (socialWrap) {
      const socials = [
        { url: s.facebookUrl, hosts: ['facebook.com', 'fb.com', 'fb.watch'], icon: 'fa-brands fa-facebook-f', label: 'فيسبوك', cls: 'bg-blue-600 text-white' },
        { url: s.instagramUrl, hosts: ['instagram.com', 'instagr.am'], icon: 'fa-brands fa-instagram', label: 'إنستجرام', cls: 'bg-pink-600 text-white' },
        { url: s.tiktokUrl, hosts: ['tiktok.com'], icon: 'fa-brands fa-tiktok', label: 'تيك توك', cls: 'bg-slate-900 text-white' },
        { url: s.whatsappChannelUrl, hosts: ['whatsapp.com', 'wa.me'], icon: 'fa-brands fa-whatsapp', label: 'قناة واتساب', cls: 'bg-emerald-600 text-white' }
      ].filter(x => x.url && isSocialUrlFor(x.url, x.hosts));
      socialWrap.innerHTML = socials.map(x =>
        `<a href="${escapeHTML(x.url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold shadow-xs hover:opacity-90 transition ${x.cls}">
          <i class="${x.icon}"></i><span>${x.label}</span>
        </a>`
      ).join('');
    }

    // Contact rows (only show when configured in Firestore settings)
    const waClean = formatWhatsAppNumber(s.whatsappNumber);
    const waBtn = document.getElementById('floating-whatsapp-btn');
    const waRow = document.getElementById('footer-whatsapp-row');
    if (waClean) {
      if (waBtn) {
        waBtn.href = `https://wa.me/${waClean}`;
        waBtn.classList.remove('hidden');
      }
      if (waRow) {
        waRow.classList.remove('hidden');
        setText('footer-whatsapp', `+${waClean}`);
      }
    } else {
      if (waBtn) waBtn.classList.add('hidden');
      if (waRow) waRow.classList.add('hidden');
    }

    const vfRow = document.getElementById('footer-vodafone-row');
    if (s.vodafoneCashNumber && vfRow) {
      vfRow.classList.remove('hidden');
      setText('footer-vodafone', s.vodafoneCashNumber);
    } else if (vfRow) {
      vfRow.classList.add('hidden');
    }

    const ipaRow = document.getElementById('footer-instapay-row');
    if (s.instapayAddress && ipaRow) {
      ipaRow.classList.remove('hidden');
      setText('footer-instapay', s.instapayAddress);
    } else if (ipaRow) {
      ipaRow.classList.add('hidden');
    }

    syncDynamicSeoMetadata(state.currentProduct && !document.getElementById('product-detail-modal')?.classList.contains('hidden') ? state.currentProduct : null);
  }

  function buildCanonicalStoreUrl(extraProdId = '') {
    try {
      const u = new URL(window.location.href);
      const host = (u.hostname || '').toLowerCase();
      const isSharedHost = host.endsWith('github.io') || host === 'localhost' || host === '127.0.0.1';
      const cleanUrl = new URL(u.origin + u.pathname);
      if (isSharedHost && state.shopId && state.shopId !== 'SHOP_DEMO') {
        cleanUrl.searchParams.set('shop', state.shopId);
      }
      if (extraProdId) {
        cleanUrl.searchParams.set('prod', String(extraProdId));
      }
      return cleanUrl.toString();
    } catch (_) {
      return window.location.href;
    }
  }

  function syncDynamicSeoMetadata(focusedProd = null) {
    try {
      const s = state.settings || {};
      const storeName = (s.storeName || 'المتجر الإلكتروني').trim();
      const tagline = (stripAllGovernoratesClaim(s.tagline) || 'أزياء عصرية').trim();
      const baseDesc = (s.heroSubtitle || `${storeName} — ${tagline}. تسوق أحدث الموديلات مع المعاينة قبل الاستلام.`).trim();
      const defaultLogo = (() => {
        try { return new URL('icons/icon-512.png', window.location.href).toString(); } catch (_) { return 'icons/icon-512.png'; }
      })();
      const storeImg = (s.logoUrl && /^https?:\/\//i.test(s.logoUrl)) ? s.logoUrl : defaultLogo;

      const setAttr = (id, attr, val) => {
        const el = document.getElementById(id);
        if (el && val) el.setAttribute(attr, val);
      };

      if (focusedProd) {
        const prodTitle = `${focusedProd.name} | ${storeName}`;
        const prodDesc = (focusedProd.description || `${focusedProd.name} (${focusedProd.category || 'أزياء'}) متوفر الآن في ${storeName} بسعر ${Number(focusedProd.price || 0)} ج.م.`).slice(0, 160);
        const prodImg = (Array.isArray(focusedProd.images) && focusedProd.images[0] && /^https?:\/\//i.test(focusedProd.images[0]))
          ? focusedProd.images[0]
          : storeImg;
        const prodUrl = buildCanonicalStoreUrl(focusedProd.id);

        document.title = prodTitle;
        setAttr('bayan-canonical', 'href', prodUrl);
        setAttr('bayan-og-url', 'content', prodUrl);
        setAttr('bayan-meta-desc', 'content', prodDesc);
        setAttr('bayan-og-title', 'content', prodTitle);
        setAttr('bayan-og-desc', 'content', prodDesc);
        setAttr('bayan-og-image', 'content', prodImg);
        setAttr('bayan-tw-title', 'content', prodTitle);
        setAttr('bayan-tw-desc', 'content', prodDesc);
        setAttr('bayan-tw-image', 'content', prodImg);

        const avail = isProductAvailable(focusedProd) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
        const r = typeof getProductAvgRating === 'function' ? getProductAvgRating(focusedProd) : { count: 0, avg: 0 };
        const productSchema = {
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: focusedProd.name,
          description: prodDesc,
          image: Array.isArray(focusedProd.images) && focusedProd.images.length ? focusedProd.images : [prodImg],
          sku: focusedProd.code || focusedProd.id,
          category: focusedProd.category || 'أزياء',
          brand: { '@type': 'Brand', name: storeName },
          offers: {
            '@type': 'Offer',
            url: prodUrl,
            priceCurrency: 'EGP',
            price: Number(focusedProd.price || 0),
            availability: avail,
            itemCondition: 'https://schema.org/NewCondition'
          }
        };
        if (r.count > 0) {
          productSchema.aggregateRating = {
            '@type': 'AggregateRating',
            ratingValue: Number(r.avg || 5),
            reviewCount: Number(r.count)
          };
        }
        const ldEl = document.getElementById('bayan-jsonld');
        if (ldEl) ldEl.textContent = JSON.stringify(productSchema);
        return;
      }

      const storeUrl = buildCanonicalStoreUrl('');
      const pageTitle = `${storeName} | ${tagline}`;
      document.title = pageTitle;
      setAttr('bayan-canonical', 'href', storeUrl);
      setAttr('bayan-og-url', 'content', storeUrl);
      setAttr('bayan-meta-desc', 'content', baseDesc.slice(0, 160));
      setAttr('bayan-og-title', 'content', pageTitle);
      setAttr('bayan-og-desc', 'content', baseDesc.slice(0, 160));
      setAttr('bayan-og-image', 'content', storeImg);
      setAttr('bayan-tw-title', 'content', pageTitle);
      setAttr('bayan-tw-desc', 'content', baseDesc.slice(0, 160));
      setAttr('bayan-tw-image', 'content', storeImg);

      const sameAs = [s.facebookUrl, s.instagramUrl, s.tiktokUrl, s.whatsappChannelUrl]
        .filter(u => u && /^https?:\/\//i.test(u));

      const visProds = typeof getStoreVisibleProducts === 'function' ? getStoreVisibleProducts().slice(0, 12) : [];
      const storeNode = {
        '@type': 'ClothingStore',
        name: storeName,
        description: baseDesc,
        url: storeUrl,
        image: storeImg,
        priceRange: '$$',
        address: { '@type': 'PostalAddress', addressCountry: 'EG' }
      };
      if (s.whatsappNumber) storeNode.telephone = s.whatsappNumber;
      if (sameAs.length) storeNode.sameAs = sameAs;

      const graph = [storeNode];
      if (visProds.length) {
        graph.push({
          '@type': 'ItemList',
          name: `منتجات ${storeName}`,
          numberOfItems: visProds.length,
          itemListElement: visProds.map((p, idx) => ({
            '@type': 'ListItem',
            position: idx + 1,
            item: {
              '@type': 'Product',
              name: p.name,
              url: buildCanonicalStoreUrl(p.id),
              image: (Array.isArray(p.images) && p.images[0]) ? p.images[0] : storeImg,
              offers: {
                '@type': 'Offer',
                priceCurrency: 'EGP',
                price: Number(p.price || 0),
                availability: isProductAvailable(p) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock'
              }
            }
          }))
        });
      }
      const ldEl = document.getElementById('bayan-jsonld');
      if (ldEl) ldEl.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
    } catch (_) { }
  }

  /* =========================================================================
   * 4. FIRESTORE MULTI-TENANT LIVE SUBSCRIPTIONS
   * ========================================================================= */
  function initFirestoreListeners() {
    const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
    if (!db) {
      state.productsLoaded = true;
      renderStorefront();
      return;
    }

    const CFG_CACHE_KEY = `bayan_store_cfg_cache_${state.shopId}`;
    const CFG_TTL_MS = 10 * 60 * 1000; // 10 دقائق لتقليل قراءات الإعدادات المتكررة
    let cfgCache = {};
    try {
      const rawCfg = localStorage.getItem(CFG_CACHE_KEY);
      if (rawCfg) cfgCache = JSON.parse(rawCfg) || {};
    } catch (_) { cfgCache = {}; }

    function saveCfgCacheEntry(section, data) {
      try {
        cfgCache[section] = { ts: Date.now(), data };
        localStorage.setItem(CFG_CACHE_KEY, JSON.stringify(cfgCache));
      } catch (_) { }
    }

    function applyGeneralSettingsData(d) {
      if (!d || typeof d !== 'object') return;
      state.settings = {
        ...state.settings,
        storeName: d.storeName || d.shopName || d.name || state.settings.storeName,
        tagline: stripAllGovernoratesClaim(d.storeSubName || d.tagline || d.subtitle || state.settings.tagline),
        announcement: stripAllGovernoratesClaim(d.announcement !== undefined ? d.announcement : (d.announcementBar !== undefined ? d.announcementBar : state.settings.announcement)),
        announcementMode: d.announcementMode || state.settings.announcementMode || 'ticker',
        accentColor: d.accentColor || d.primaryColor || state.settings.accentColor,
        logoUrl: d.storeLogo || d.logoUrl || d.logo || '',
        whatsappNumber: d.whatsappNumber || d.whatsapp || d.phone || '',
        vodafoneCashNumber: d.vodafoneCashNumber || d.vodafoneCash || '',
        instapayAddress: d.instapayAddress || d.instapay || '',
        // حد الشحن المجاني مصدره مستند الشحن بس؛ قيمة قديمة في الإعدادات العامة
        // تتاخد فقط لو مستند الشحن لسه ما وصلش، عشان ما يحصلش سباق بين المستندين.
        freeShippingThreshold: (!state._shippingThresholdLoaded && d.freeShippingThreshold !== undefined)
          ? Number(d.freeShippingThreshold)
          : state.settings.freeShippingThreshold,
        heroBadge: stripAllGovernoratesClaim(d.heroBadge || ''),
        heroTitle: d.heroTitle || '',
        heroSubtitle: stripAllGovernoratesClaim(d.heroSubtitle || ''),
        showTrustBadges: d.showTrustBadges !== false,
        trustBadges: Array.isArray(d.trustBadges) ? d.trustBadges.map(tb => ({ ...tb, title: stripAllGovernoratesClaim(tb && tb.title), desc: stripAllGovernoratesClaim(tb && tb.desc) })) : [],
        facebookUrl: d.facebookUrl || '',
        instagramUrl: d.instagramUrl || '',
        tiktokUrl: d.tiktokUrl || '',
        whatsappChannelUrl: d.whatsappChannelUrl || '',
        tgBotToken: d.tgBotToken || '',
        tgChatId: d.tgChatId || '',
        address: d.address || d.storeAddress || d.location || state.settings.address || '',
        mapUrl: d.mapUrl || d.googleMapsUrl || d.locationUrl || ''
      };
      // القائمة الجانبية (storefront_drawer.js) بتقرأ بيانات التواصل من هنا،
      // ومن غيرها كانت بتفضل على «يمكنك إضافة رقم الهاتف والعنوان...» على طول.
      // الحقول العامة بس، من غير أي بيانات داخلية.
      window.storeSettings = {
        storeName: state.settings.storeName,
        tagline: state.settings.tagline,
        whatsapp: state.settings.whatsappNumber,
        whatsappNumber: state.settings.whatsappNumber,
        phone: state.settings.whatsappNumber,
        address: state.settings.address || '',
        mapUrl: state.settings.mapUrl || '',
        facebookUrl: state.settings.facebookUrl,
        instagramUrl: state.settings.instagramUrl,
        tiktokUrl: state.settings.tiktokUrl
      };
      applyBranding();
    }

    function applyShippingSettingsData(d) {
      if (!d || typeof d !== 'object') return;
      if (d.defaultFee !== undefined) state.settings.defaultShippingFee = Math.max(0, Number(d.defaultFee) || 0);
      // قائمة الشحن = فقط المناطق اللي صاحب المحل ضافها في اللوحة، بأسمائها وأسعارها كما هي.
      // مفيش مناطق افتراضية ولا توسعة أسماء ولا سعر مخترع.
      if (Array.isArray(d.rates)) {
        state.shippingRates = d.rates
          .filter(r => r && String(r.name || r.city || '').trim())
          .map((r, i) => ({
            id: r.id || `gov_${i}`,
            name: String(r.name || r.city).trim(),
            fee: Math.max(0, Number(r.fee ?? r.price ?? 0) || 0)
          }));
      } else if (d.governorates && typeof d.governorates === 'object') {
        state.shippingRates = Object.entries(d.governorates)
          .filter(([name]) => String(name).trim())
          .map(([name, fee], i) => ({
            id: `gov_${i}`,
            name: String(name).trim(),
            fee: Math.max(0, Number(fee) || 0)
          }));
      }
      if (d.freeShippingThreshold !== undefined) {
        const thr = Number(d.freeShippingThreshold);
        if (Number.isFinite(thr) && thr >= 0) {
          state.settings.freeShippingThreshold = thr;
          state._shippingThresholdLoaded = true;
        }
      }
      if (d.minOrderAmount !== undefined) {
        state.settings.minOrderAmount = Math.max(0, Number(d.minOrderAmount) || 0);
      }
      if (d.estimatedTime) state.settings.estimatedTime = String(d.estimatedTime);
      if (d.returnPolicyText !== undefined) state.settings.returnPolicyText = String(d.returnPolicyText || '');
      if (d.prepaidShippingMode) state.settings.prepaidShippingMode = String(d.prepaidShippingMode);
      if (Array.isArray(d.customPaymentMethods)) {
        state.settings.customPaymentMethods = d.customPaymentMethods;
        syncCustomPaymentMethodsUI();
      }
      if (d.showStockCountToCustomers !== undefined) {
        state.settings.showStockCountToCustomers = d.showStockCountToCustomers !== false;
        renderStorefront();
        if (state.currentProduct && !document.getElementById('product-detail-modal').classList.contains('hidden')) {
          renderPdVariants();
          updatePdStockPill();
        }
      }
      // قوائم المحافظات تتحدث بأسعار الشحن الجديدة مع الحفاظ على اختيار الزبون
      populateGovSelect('qo-gov');
      populateGovSelect('cc-gov');
    }

    // 1) Settings -> general (مستمع حي: أي تعديل في اللوحة يسمّع فوراً)
    if (cfgCache.general && cfgCache.general.data) applyGeneralSettingsData(cfgCache.general.data);
    db.collection('settings').doc('general').onSnapshot((doc) => {
      if (!doc.exists) return;
      const d = doc.data() || {};
      saveCfgCacheEntry('general', d);
      applyGeneralSettingsData(d);
      renderStorefront();
    }, (err) => console.warn('Settings live warning:', err));

    // 2) Settings -> shipping (مستمع حي)
    if (cfgCache.shipping && cfgCache.shipping.data) applyShippingSettingsData(cfgCache.shipping.data);
    db.collection('settings').doc('shipping').onSnapshot((doc) => {
      if (!doc.exists) return;
      const d = doc.data() || {};
      saveCfgCacheEntry('shipping', d);
      applyShippingSettingsData(d);
      renderStorefront();
      if (typeof recalcQuickOrderSummary === 'function') recalcQuickOrderSummary();
      if (typeof recalcCartCheckoutSummary === 'function') recalcCartCheckoutSummary();
      if (typeof renderCartDrawer === 'function') renderCartDrawer();
    }, (err) => console.warn('Shipping live warning:', err));

    // 2.2) Visibility & Live Availability Control from Admin Panel (يسمّع فوراً في المتجر)
    const VIS_CACHE_KEY = `bayan_store_visibility_${state.shopId}`;
    try {
      const rawVis = localStorage.getItem(VIS_CACHE_KEY);
      if (rawVis) {
        const pv = JSON.parse(rawVis);
        if (pv && typeof pv === 'object') {
          state.visibility = {
            productsMode: ['all', 'available', 'unavailable'].includes(pv.productsMode) ? pv.productsMode : 'all',
            sizesMode: ['all', 'available', 'unavailable'].includes(pv.sizesMode) ? pv.sizesMode : 'all',
            colorsMode: ['all', 'available', 'unavailable'].includes(pv.colorsMode) ? pv.colorsMode : 'all',
            showStockCounts: pv.showStockCounts !== false,
            showCardVariants: pv.showCardVariants !== false,
            catalogVersion: Number(pv.catalogVersion || 0)
          };
          state.settings.showStockCountToCustomers = state.visibility.showStockCounts !== false;
        }
      }
    } catch (_) { }

    const CACHE_META_KEY = `bayan_store_prods_meta_${state.shopId}`;
    const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 ساعة أو عند تغيّر catalogVersion
    let lastLoadedCacheTs = 0;
    let lastLoadedCatalogVer = 0;
    let isFetchingLiveProducts = false;
    let pendingProductsFetch = null; // 'full' أو sinceIso — إشارة وصلت أثناء جلب ما تضيعش
    let productsListenerActive = false;
    let productsListenerReady = false;
    let productsCacheSaveTimer = null;

    try {
      const metaRaw = localStorage.getItem(CACHE_META_KEY);
      if (metaRaw) {
        const meta = JSON.parse(metaRaw);
        lastLoadedCacheTs = Number(meta?.ts || 0);
        lastLoadedCatalogVer = Number(meta?.catalogVersion || 0);
      }
    } catch (_) { }

    function queuePendingProductsFetch() {
      const pending = pendingProductsFetch;
      pendingProductsFetch = null;
      if (!pending || productsListenerReady) return;
      if (pending === 'full') fetchLiveProductsFromFirestore();
      else fetchIncrementalProductsFromFirestore(pending);
    }

    async function fetchLiveProductsFromFirestore() {
      if (isFetchingLiveProducts) { pendingProductsFetch = 'full'; return; }
      isFetchingLiveProducts = true;
      try {
        const snap = await db.collection('products').get();
        const list = [];
        snap.forEach((doc) => {
          const prod = normalizeProduct(doc.id, doc.data() || {});
          if (prod.active !== false && prod.isFrozen !== true && prod.isDeleted !== true) {
            list.push(prod);
          }
        });
        state.products = list;
        state.productsLoaded = true;
        lastLoadedCacheTs = Date.now();
        lastLoadedCatalogVer = Number(state.visibility?.catalogVersion || lastLoadedCacheTs);
        try {
          localStorage.setItem(CACHE_META_KEY, JSON.stringify({ ts: lastLoadedCacheTs, catalogVersion: lastLoadedCatalogVer }));
        } catch (_) { }
        if (typeof BayanIDB !== 'undefined' && typeof BayanIDB.saveAllProducts === 'function') {
          try { localStorage.setItem(`bayan_idb_source_${state.shopId}`, 'storefront'); } catch (_) { }
          BayanIDB.saveAllProducts(list).catch(() => { });
        }
        renderStorefront();
        if (state.currentProduct && !document.getElementById('product-detail-modal').classList.contains('hidden')) {
          const freshProd = state.products.find(p => p.id === state.currentProduct.id);
          if (freshProd) {
            state.currentProduct = freshProd;
            ensureValidPdSelection(freshProd);
            renderPdVariants();
            updatePdStockPill();
            renderPdOfferTiers();
            recalcQuickOrderSummary();
          }
        }
      } catch (err) {
        console.warn('Products fetch warning:', err);
        state.productsLoaded = true;
        renderStorefront();
      } finally {
        isFetchingLiveProducts = false;
        queuePendingProductsFetch();
      }
    }

    async function fetchIncrementalProductsFromFirestore(sinceIso) {
      if (isFetchingLiveProducts) {
        if (pendingProductsFetch !== 'full') pendingProductsFetch = sinceIso;
        return;
      }
      if (!Array.isArray(state.products) || state.products.length === 0) {
        return fetchLiveProductsFromFirestore();
      }
      isFetchingLiveProducts = true;
      try {
        const snap = await db.collection('products').where('updatedAt', '>=', sinceIso).get();
        const prodMap = new Map(state.products.map(p => [String(p.id), p]));
        snap.forEach((doc) => {
          const prod = normalizeProduct(doc.id, doc.data() || {});
          if (prod.active !== false && prod.isFrozen !== true && prod.isDeleted !== true) {
            prodMap.set(String(prod.id), prod);
          } else {
            prodMap.delete(String(prod.id));
          }
        });
        state.products = Array.from(prodMap.values());
        state.productsLoaded = true;
        lastLoadedCacheTs = Date.now();
        lastLoadedCatalogVer = Number(state.visibility?.catalogVersion || lastLoadedCacheTs);
        try {
          localStorage.setItem(CACHE_META_KEY, JSON.stringify({ ts: lastLoadedCacheTs, catalogVersion: lastLoadedCatalogVer }));
        } catch (_) { }
        if (typeof BayanIDB !== 'undefined' && typeof BayanIDB.saveAllProducts === 'function') {
          try { localStorage.setItem(`bayan_idb_source_${state.shopId}`, 'storefront'); } catch (_) { }
          BayanIDB.saveAllProducts(state.products).catch(() => { });
        }
        renderStorefront();
        if (state.currentProduct && !document.getElementById('product-detail-modal').classList.contains('hidden')) {
          const freshProd = state.products.find(p => p.id === state.currentProduct.id);
          if (freshProd) {
            state.currentProduct = freshProd;
            ensureValidPdSelection(freshProd);
            renderPdVariants();
            updatePdStockPill();
            renderPdOfferTiers();
            recalcQuickOrderSummary();
          }
        }
      } catch (err) {
        console.warn('Incremental products fetch fallback to full:', err);
        isFetchingLiveProducts = false;
        return fetchLiveProductsFromFirestore();
      } finally {
        isFetchingLiveProducts = false;
        queuePendingProductsFetch();
      }
    }

    // مستمع لحظي على المنتجات نفسها: أي تعديل سعر/صورة/مخزون أو حذف نهائي
    // من اللوحة أو بيان الكبير أو طلب زبون يسمّع في المتجر المفتوح في ثواني،
    // من غير اعتماد على إشارة catalogVersion ولا على ساعة جهاز اللوحة.
    function applyLiveProductsList(list) {
      state.products = list;
      state.productsLoaded = true;
      lastLoadedCacheTs = Date.now();
      lastLoadedCatalogVer = Number(state.visibility?.catalogVersion || lastLoadedCacheTs);
      try {
        localStorage.setItem(CACHE_META_KEY, JSON.stringify({ ts: lastLoadedCacheTs, catalogVersion: lastLoadedCatalogVer }));
      } catch (_) { }
      clearTimeout(productsCacheSaveTimer);
      productsCacheSaveTimer = setTimeout(() => {
        if (typeof BayanIDB !== 'undefined' && typeof BayanIDB.saveAllProducts === 'function') {
          try { localStorage.setItem(`bayan_idb_source_${state.shopId}`, 'storefront'); } catch (_) { }
          BayanIDB.saveAllProducts(state.products).catch(() => { });
        }
      }, 1500);
      renderStorefront();
      if (state.currentProduct && !document.getElementById('product-detail-modal').classList.contains('hidden')) {
        const freshProd = state.products.find(p => p.id === state.currentProduct.id);
        if (freshProd) {
          state.currentProduct = freshProd;
          ensureValidPdSelection(freshProd);
          renderPdVariants();
          updatePdStockPill();
          renderPdOfferTiers();
          recalcQuickOrderSummary();
        } else if (typeof closeProductDetail === 'function') {
          closeProductDetail();
        }
      }
    }

    function startProductsLiveListener() {
      if (productsListenerActive) return;
      productsListenerActive = true;
      db.collection('products').onSnapshot((snap) => {
        if (!productsListenerReady) {
          productsListenerReady = true;
          const list = [];
          snap.forEach((doc) => {
            const prod = normalizeProduct(doc.id, doc.data() || {});
            if (prod.active !== false && prod.isFrozen !== true && prod.isDeleted !== true) list.push(prod);
          });
          applyLiveProductsList(list);
          return;
        }
        const changes = typeof snap.docChanges === 'function' ? snap.docChanges() : [];
        if (!changes.length) return;
        const prodMap = new Map(state.products.map(p => [String(p.id), p]));
        let touched = false;
        changes.forEach((change) => {
          const docId = String(change.doc.id);
          if (change.type === 'removed') {
            if (prodMap.delete(docId)) touched = true;
            return;
          }
          const prod = normalizeProduct(change.doc.id, change.doc.data() || {});
          if (prod.active !== false && prod.isFrozen !== true && prod.isDeleted !== true) {
            prodMap.set(docId, prod);
          } else {
            prodMap.delete(docId);
          }
          touched = true;
        });
        if (touched) applyLiveProductsList(Array.from(prodMap.values()));
      }, (err) => {
        console.warn('Products live listener warning, fallback to fetch:', err);
        productsListenerActive = false;
        productsListenerReady = false;
        fetchLiveProductsFromFirestore();
      });
    }

    db.collection('settings').doc('visibility').onSnapshot(
      (doc) => {
        if (!doc.exists) return;
        const d = doc.data() || {};
        const nextVis = {
          productsMode: ['all', 'available', 'unavailable'].includes(d.productsMode) ? d.productsMode : 'all',
          sizesMode: ['all', 'available', 'unavailable'].includes(d.sizesMode) ? d.sizesMode : 'all',
          colorsMode: ['all', 'available', 'unavailable'].includes(d.colorsMode) ? d.colorsMode : 'all',
          showStockCounts: d.showStockCounts !== false,
          showCardVariants: d.showCardVariants !== false,
          catalogVersion: Number(d.catalogVersion || 0)
        };
        state.visibility = nextVis;
        state.settings.showStockCountToCustomers = nextVis.showStockCounts !== false;
        try { localStorage.setItem(VIS_CACHE_KEY, JSON.stringify(nextVis)); } catch (_) { }

        // مقارنة بعدم التساوي مش بالأكبر، عشان ساعة جهاز اللوحة لو متأخرة
        // ما تخليش الإشارة تبان قديمة. والمستمع اللحظي على المنتجات هو الأساس،
        // فالجلب هنا احتياطي بس لو المستمع لسه ما جاهزش.
        const verChanged = nextVis.catalogVersion > 0 && lastLoadedCatalogVer > 0 && nextVis.catalogVersion !== lastLoadedCatalogVer;
        if (verChanged && !productsListenerReady) {
          const safeSince = new Date(Math.max(0, lastLoadedCacheTs - 5 * 60 * 1000)).toISOString();
          fetchIncrementalProductsFromFirestore(safeSince);
          return;
        }
        renderStorefront();
        if (state.currentProduct && !document.getElementById('product-detail-modal').classList.contains('hidden')) {
          ensureValidPdSelection(state.currentProduct);
          renderPdVariants();
          updatePdStockPill();
          renderPdOfferTiers();
          recalcQuickOrderSummary();
        }
      },
      () => { }
    );

    // 2.5) Custom Categories from Admin Panel (مستمع حي)
    if (cfgCache.categories && Array.isArray(cfgCache.categories.data)) {
      state.customCategories = cfgCache.categories.data.map(c => String(c || '').trim()).filter(Boolean);
      renderCategoryPills();
    }
    db.collection('settings').doc('categories').onSnapshot((doc) => {
      const list = (doc.exists && Array.isArray(doc.data().list)) ? doc.data().list : [];
      saveCfgCacheEntry('categories', list);
      state.customCategories = list.map(c => String(c || '').trim()).filter(Boolean);
      renderCategoryPills();
    }, () => { });

    // 3) Products — الكاش المحلي للعرض السريع بس، وبعده مستمع لحظي على المنتجات
    // نفسها يصحح أي قديم في ثواني مهما كان عمر الكاش، فالزبون ما يفضلش شايف
    // سعر أو مخزون قديم لحد 24 ساعة.
    (async () => {
      try {
        if (typeof BayanIDB !== 'undefined' && typeof BayanIDB.getAllProducts === 'function') {
          const cachedItems = await BayanIDB.getAllProducts();
          if (Array.isArray(cachedItems) && cachedItems.length > 0 && lastLoadedCacheTs > 0) {
            // الكاش مشترك مع لوحة التحكم اللي بتكتب المنتجات الخام (الألوان نصوص)،
            // فلازم نطبّع كل منتج قبل العرض وإلا الألوان والمخزون يبانوا نافدين
            state.products = cachedItems
              .filter(p => p && (p.id || p.firestoreId))
              .map(p => normalizeProduct(String(p.firestoreId || p.id), p))
              .filter(p => p.active !== false && p.isFrozen !== true && p.isDeleted !== true);
            state.productsLoaded = true;
            renderStorefront();
          }
        }
      } catch (_) { }

      startProductsLiveListener();
    })();

    // 4) Coupons (كاش محلي 15 دقيقة + حد أقصى 50 كوبون لتقليل قراءات Firestore)
    (() => {
      const cacheKey = `bayan_store_coupons_v1_${state.shopId}`;
      const TTL = 15 * 60 * 1000;
      const applyCoupons = (list) => {
        state.coupons = list;
        try {
          const banner = document.getElementById('coupon-banner');
          const active = (list || []).find(c => c.active && c.value > 0 && (!c.maxUses || c.usedCount < c.maxUses));
          if (banner && active) {
            const disc = active.type === 'percent' ? ('خصم ' + active.value + '%') : ('خصم ' + active.value + ' ج.م');
            banner.innerHTML = '🎟️ عرض خاص: استخدم كوبون <strong dir="ltr">' + escapeHTML(active.code) + '</strong> وخد ' + disc + (active.minOrder ? (' على طلبات من ' + active.minOrder + ' ج.م') : '') + ' — اكتبه في خانة الكوبون وانت بتطلب';
            banner.classList.remove('hidden');
          } else if (banner) banner.classList.add('hidden');
        } catch (_) { }
        try {
          if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onCouponsReady === 'function') {
            window.BayanAbandonedCartTracker.onCouponsReady();
          }
        } catch (_) { }
      };
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.list)) applyCoupons(parsed.list);
        }
      } catch (_) { }

      db.collection('coupons').limit(50).onSnapshot((snap) => {
        const list = [];
        snap.forEach((doc) => {
          const c = doc.data() || {};
          if (c.code) {
            list.push({
              id: doc.id,
              code: String(c.code).trim().toUpperCase(),
              type: c.type || 'percent',
              value: Number(c.value || c.discount || 0),
              minOrder: Number(c.minOrder || 0),
              maxUses: Number(c.maxUses || 0),
              usedCount: Number(c.usedCount || 0),
              expireAt: c.expireAt || null,
              active: c.active !== false
            });
          }
        });
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), list })); } catch (_) { }
        applyCoupons(list);
      }, (err) => console.warn('Coupons live warning:', err));
    })();

    // 5) Testimonials (كاش محلي 15 دقيقة + حد أقصى 50 تقييم لتقليل قراءات Firestore)
    (() => {
      const cacheKey = `bayan_store_testi_v1_${state.shopId}`;
      const TTL = 15 * 60 * 1000;
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.list)) {
            state.testimonials = parsed.list;
            renderTestimonials();
          }
        }
      } catch (_) { }

      db.collection('testimonials').limit(50).onSnapshot((snap) => {
        const list = [];
        snap.forEach(doc => list.push({ id: doc.id, ...(doc.data() || {}) }));
        list.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
        try { localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), list })); } catch (_) { }
        state.testimonials = list;
        renderTestimonials();
      }, (err) => console.warn('Testimonials live warning:', err));
    })();
  }

  /* =========================================================================
   * 5. STOREFRONT RENDERING (DYNAMIC CATEGORIES, SEARCH, SORT, GRID)
   * ========================================================================= */
  function getEffectiveTotalStock(prod) {
    if (!prod) return 0;
    const vs = prod.variantsStock;
    let total = Math.max(0, Number(prod.stock ?? 0));
    if (vs && typeof vs === 'object' && Object.keys(vs).length > 0) {
      total = Object.values(vs).reduce((sum, v) => sum + Math.max(0, Number(v) || 0), 0);
    }
    const dailyLimit = Math.max(0, Number(prod.dailySalesLimit || 0));
    if (dailyLimit > 0) {
      const todayISO = new Date().toISOString().slice(0, 10);
      const soldToday = (prod.dailySoldDate === todayISO) ? Math.max(0, Number(prod.dailySoldCount || 0)) : 0;
      total = Math.min(total, Math.max(0, dailyLimit - soldToday));
    }
    return total;
  }

  function isProductAvailable(prod) {
    if (!prod || prod.active === false || prod.isFrozen === true || prod.isDeleted === true || prod.inStock === false) return false;
    return getEffectiveTotalStock(prod) > 0;
  }

  function getColorStockTotal(prod, colorName) {
    if (!prod || prod.inStock === false || prod.active === false || prod.isFrozen === true || prod.isDeleted === true) return 0;
    const vs = prod.variantsStock;
    if (vs && typeof vs === 'object' && Object.keys(vs).length > 0) {
      const target = String(colorName || '').trim();
      const matching = Object.keys(vs).filter(k => (String(k).split('|')[1] || '').trim() === target);
      if (!matching.length) return 0;
      return matching.reduce((s, k) => s + Math.max(0, Number(vs[k]) || 0), 0);
    }
    return getEffectiveTotalStock(prod);
  }

  function getSizeStockTotal(prod, sizeName, selectedColor = '') {
    if (!prod || prod.inStock === false || prod.active === false || prod.isFrozen === true || prod.isDeleted === true) return 0;
    const vs = prod.variantsStock;
    if (vs && typeof vs === 'object' && Object.keys(vs).length > 0) {
      const targetSz = String(sizeName || '').trim();
      const targetCol = String(selectedColor || '').trim();
      const hasColors = Array.isArray(prod.colors) && prod.colors.length > 0;
      const matching = Object.keys(vs).filter(k => {
        const parts = String(k).split('|');
        const kSz = (parts[0] || '').trim();
        const kCol = (parts[1] || '').trim();
        if (kSz !== targetSz) return false;
        if (targetCol && hasColors) return kCol === targetCol;
        return true;
      });
      if (!matching.length) return 0;
      return matching.reduce((s, k) => s + Math.max(0, Number(vs[k]) || 0), 0);
    }
    return getEffectiveTotalStock(prod);
  }

  function getVisibleColorsForProduct(prod) {
    const colors = Array.isArray(prod?.colors) ? prod.colors : [];
    const mode = (state.visibility && state.visibility.colorsMode) || 'all';
    if (mode === 'available') return colors.filter(c => getColorStockTotal(prod, c.name) > 0);
    if (mode === 'unavailable') return colors.filter(c => getColorStockTotal(prod, c.name) <= 0);
    return colors;
  }

  function getVisibleSizesForProduct(prod, selectedColor = '') {
    const sizes = Array.isArray(prod?.sizes) ? prod.sizes : [];
    const mode = (state.visibility && state.visibility.sizesMode) || 'all';
    if (mode === 'available') return sizes.filter(sz => getSizeStockTotal(prod, sz, selectedColor) > 0);
    if (mode === 'unavailable') return sizes.filter(sz => getSizeStockTotal(prod, sz, selectedColor) <= 0);
    return sizes;
  }

  function getStoreVisibleProducts() {
    const mode = (state.visibility && state.visibility.productsMode) || 'all';
    if (mode === 'available') return state.products.filter(p => isProductAvailable(p));
    if (mode === 'unavailable') return state.products.filter(p => !isProductAvailable(p));
    return state.products;
  }

  function ensureValidPdSelection(prod) {
    if (!prod) return;
    const visColors = getVisibleColorsForProduct(prod);
    if (!visColors.some(c => c.name === state.pdSelectedColor)) {
      const availColor = visColors.find(c => getColorStockTotal(prod, c.name) > 0);
      state.pdSelectedColor = (availColor || visColors[0])?.name || '';
    }
    const visSizes = getVisibleSizesForProduct(prod, state.pdSelectedColor);
    if (!visSizes.some(sz => sz === state.pdSelectedSize) || getSizeStockTotal(prod, state.pdSelectedSize, state.pdSelectedColor) <= 0) {
      const availSize = visSizes.find(sz => getSizeStockTotal(prod, sz, state.pdSelectedColor) > 0);
      if (availSize) {
        state.pdSelectedSize = availSize;
      } else if (!visSizes.some(sz => sz === state.pdSelectedSize)) {
        state.pdSelectedSize = visSizes[0] || '';
      }
    }
  }

  function renderStorefront() {
    renderCategoryPills();
    renderFilterOptions();
    renderProductsGrid();
    updateBadges();
    if (!state._openedInitialProdParam && state.productsLoaded && state.products.length) {
      state._openedInitialProdParam = true;
      try {
        const prodParam = new URLSearchParams(window.location.search || '').get('prod');
        if (prodParam) {
          const target = state.products.find(p => String(p.id) === prodParam || String(p.pos_id) === prodParam || String(p.code) === prodParam);
          if (target) openProductDetail(target.id);
        }
      } catch (_) { }
    }
  }

  function renderCategoryPills() {
    const wrap = document.getElementById('category-select');
    if (!wrap) return;
    const baseList = getStoreVisibleProducts();
    const productCats = Array.from(new Set(baseList.map(p => (p.category || '').trim()).filter(Boolean)));
    const custom = Array.isArray(state.customCategories) ? state.customCategories : [];
    // أقسام اللوحة بترتيبها الأول (اللي فيها منتجات)، وبعدها أي قسم منتجات مش في القائمة
    const ordered = custom.filter(c => productCats.includes(c));
    const rest = productCats.filter(c => !ordered.includes(c));
    const uniqueCats = [...ordered, ...rest];
    const hasNewProducts = baseList.some(p => Boolean(p.isNew));
    const categories = hasNewProducts ? ['الكل', '🔥 وصل حديثاً', ...uniqueCats] : ['الكل', ...uniqueCats];

    if (!categories.includes(state.activeCategory)) {
      state.activeCategory = 'الكل';
    }

    wrap.innerHTML = categories.map(cat =>
      `<option value="${escapeHTML(cat)}" ${state.activeCategory === cat ? 'selected' : ''}>${escapeHTML(cat)}</option>`
    ).join('');
    wrap.value = state.activeCategory;
  }

  function filterByCategory(cat) {
    state.activeCategory = cat;
    renderCategoryPills();
    renderProductsGrid();
  }

  function toggleSearchClearBtns(hasText) {
    const dc = document.getElementById('desktop-search-clear');
    const mc = document.getElementById('mobile-search-clear');
    if (dc) dc.classList.toggle('hidden', !hasText);
    if (mc) mc.classList.toggle('hidden', !hasText);
  }

  // سجل البحث المحلي: آخر بحث فوق، من غير تكرار، وكل محل لوحده
  function searchHistoryKey() {
    const shop = (typeof getActiveShopId === 'function' ? getActiveShopId() : state.shopId) || 'SHOP_DEMO';
    return 'bayan_search_history_' + shop;
  }
  function getSearchHistory() {
    try {
      const list = JSON.parse(localStorage.getItem(searchHistoryKey()) || '[]');
      return Array.isArray(list) ? list.filter(x => typeof x === 'string' && x.trim()) : [];
    } catch (_) { return []; }
  }
  function saveSearchHistory(list) {
    try { localStorage.setItem(searchHistoryKey(), JSON.stringify(list.slice(0, 10))); } catch (_) {}
  }
  function recordSearchTerm(term) {
    const t = String(term || '').trim();
    if (!t) return;
    const list = getSearchHistory().filter(x => x.toLowerCase() !== t.toLowerCase());
    list.unshift(t);
    saveSearchHistory(list);
  }
  function removeSearchTerm(term) {
    saveSearchHistory(getSearchHistory().filter(x => x !== term));
    renderSearchHistory();
  }
  function hideSearchHistory() {
    document.querySelectorAll('.bayan-search-history').forEach(el => el.classList.add('hidden'));
  }
  function renderSearchHistory() {
    const list = getSearchHistory();
    ['desktop-search', 'mobile-search'].forEach(id => {
      const input = document.getElementById(id);
      if (!input || !input.parentElement) return;
      let box = input.parentElement.querySelector('.bayan-search-history');
      if (!box) {
        box = document.createElement('div');
        box.className = 'bayan-search-history hidden absolute right-0 left-0 top-full mt-2 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden';
        input.parentElement.appendChild(box);
      }
      if (!list.length || document.activeElement !== input) { box.classList.add('hidden'); return; }
      box.innerHTML = '<div class="px-4 pt-3 pb-1 text-[11px] font-extrabold text-slate-400">عمليات بحث سابقة</div>' + list.map(term => `
        <div class="flex items-center gap-1 px-2 py-0.5 hover:bg-slate-50">
          <button type="button" data-search-term="${escapeHTML(term)}" class="bayan-search-history-item flex-1 text-right px-2 py-2 text-sm font-bold text-slate-700 flex items-center gap-2 min-w-0">
            <i class="fa-solid fa-clock-rotate-left text-slate-300 text-xs shrink-0"></i>
            <span class="truncate">${escapeHTML(term)}</span>
          </button>
          <button type="button" data-remove-term="${escapeHTML(term)}" title="مسح من سجل البحث" aria-label="مسح من سجل البحث"
            class="bayan-search-history-remove w-7 h-7 rounded-full text-slate-400 hover:bg-rose-100 hover:text-rose-600 flex items-center justify-center shrink-0 transition">
            <i class="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>`).join('') + '<div class="pb-2"></div>';
      box.classList.remove('hidden');
      box.querySelectorAll('.bayan-search-history-item').forEach(btn => {
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const term = btn.getAttribute('data-search-term') || '';
          recordSearchTerm(term);
          hideSearchHistory();
          handleSearch(term);
        });
      });
      box.querySelectorAll('.bayan-search-history-remove').forEach(btn => {
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          removeSearchTerm(btn.getAttribute('data-remove-term') || '');
          input.focus();
        });
      });
    });
  }
  function initSearchHistory() {
    ['desktop-search', 'mobile-search'].forEach(id => {
      const input = document.getElementById(id);
      if (!input || input.dataset.historyReady) return;
      input.dataset.historyReady = '1';
      input.setAttribute('autocomplete', 'off');
      input.addEventListener('focus', renderSearchHistory);
      input.addEventListener('click', renderSearchHistory);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { recordSearchTerm(input.value); hideSearchHistory(); }
        if (e.key === 'Escape') hideSearchHistory();
      });
      input.addEventListener('blur', () => setTimeout(hideSearchHistory, 150));
    });
    document.addEventListener('mousedown', (e) => {
      if (!e.target.closest('#desktop-search, #mobile-search, .bayan-search-history')) hideSearchHistory();
    });
  }

  function clearSearchInput() {
    const d = document.getElementById('desktop-search');
    const m = document.getElementById('mobile-search');
    if (d) d.value = '';
    if (m) m.value = '';
    state.searchQuery = '';
    toggleSearchClearBtns(false);
    renderProductsGrid();
  }

  function handleSearch(val) {
    state.searchQuery = val.trim().toLowerCase();
    state.visibleCount = 16;
    const d = document.getElementById('desktop-search');
    const m = document.getElementById('mobile-search');
    if (d && d.value !== val) d.value = val;
    if (m && m.value !== val) m.value = val;
    toggleSearchClearBtns(val.length > 0);
    clearTimeout(state._searchHistoryTimer);
    if (val.trim()) state._searchHistoryTimer = setTimeout(() => recordSearchTerm(val), 900);
    clearTimeout(state._searchTimer);
    state._searchTimer = setTimeout(() => {
      renderProductsGrid();
      if (state.searchQuery.length >= 2) {
        const prodSec = document.getElementById('products-section') || document.getElementById('products-grid');
        if (prodSec) {
          const rect = prodSec.getBoundingClientRect();
          if (rect.top > window.innerHeight * 0.65) {
            prodSec.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      }
    }, 120);
  }


  // 🎤 بحث بالصوت بالعربي: الكلام يتحول لنص ويشتغل بنفس البحث وسجل البحث
  let _voiceRecognition = null;
  function voiceSearchSupported() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }
  function initVoiceSearch() {
    if (!voiceSearchSupported()) return;
    ['desktop-search-voice', 'mobile-search-voice'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) { btn.classList.remove('hidden'); btn.classList.add('flex'); }
    });
  }
  function startVoiceSearch(inputId) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = document.getElementById(inputId === 'mobile-search' ? 'mobile-search-voice' : 'desktop-search-voice');
    if (!SR) {
      if (typeof showToast === 'function') showToast('البحث بالصوت مش مدعوم في المتصفح ده، اكتب اللي بتدور عليه', 'error');
      return;
    }
    try { if (_voiceRecognition) _voiceRecognition.stop(); } catch (_) {}
    const rec = new SR();
    _voiceRecognition = rec;
    rec.lang = 'ar-EG';
    rec.interimResults = true;
    rec.continuous = false;
    const setListening = (on) => {
      if (!btn) return;
      btn.classList.toggle('bg-rose-500', on);
      btn.classList.toggle('text-white', on);
      btn.classList.toggle('animate-pulse', on);
      btn.title = on ? 'بيسمعك... اتكلم دلوقتي' : 'بحث بالصوت';
    };
    setListening(true);
    const input = document.getElementById(inputId);
    if (input) { input.placeholder = '🎤 بيسمعك... اتكلم دلوقتي'; }
    rec.onresult = (e) => {
      let transcript = '';
      for (let i = 0; i < e.results.length; i++) transcript += e.results[i][0].transcript;
      transcript = transcript.trim();
      if (transcript) handleSearch(transcript);
      const last = e.results[e.results.length - 1];
      if (last && last.isFinal && transcript) recordSearchTerm(transcript);
    };
    rec.onerror = (e) => {
      setListening(false);
      if (e && e.error === 'not-allowed' && typeof showToast === 'function') {
        showToast('اسمح باستخدام المايك عشان البحث بالصوت يشتغل', 'error');
      }
    };
    rec.onend = () => {
      setListening(false);
      if (input) input.placeholder = inputId === 'mobile-search' ? 'ابحث في المتجر...' : 'ابحث عن منتج، قسم، موديل...';
      _voiceRecognition = null;
    };
    try { rec.start(); } catch (_) { setListening(false); }
  }

  // 🎨 عائلات ألوان نظيفة للفلتر: أسماء الألوان في البيانات فيها صيغ كتير
  // لنفس اللون (أسود/اسود/بلاك...) وقيم مش ألوان أصلاً، فالفلتر كان 80+ اختيار.
  // بنجمع كل صيغة تحت عيلتها، واللي مش لون معروف ما يظهرش في الفلتر
  // (المنتج نفسه يفضل ظاهر، واسم لونه الأصلي يفضل زي ما هو في التفاصيل).
  const COLOR_FAMILIES = [
    ['أسود', ['اسود', 'سوداء', 'بلاك', 'black']],
    ['أوف وايت', ['اوف وايت', 'اوفوايت', 'off white', 'offwhite', 'كريمي', 'سكري']],
    ['أبيض', ['ابيض', 'بيضاء', 'وايت', 'white']],
    ['كافيه', ['كافيه', 'كافى', 'لاتيه', 'موكا', 'كابتشينو', 'cafe', 'coffee', 'mocha']],
    ['جملي', ['جملي', 'كاميل', 'هافان', 'عسلي', 'camel', 'tan']],
    ['بني', ['بني', 'بنى', 'شوكولاته', 'كاكاو', 'brown', 'chocolate']],
    ['بيج', ['بيج', 'شامبين', 'رملي', 'beige', 'sand', 'nude']],
    ['رمادي', ['رمادي', 'رصاصي', 'جراي', 'فيراني', 'gray', 'grey']],
    ['فضي', ['فضي', 'سيلفر', 'silver']],
    ['كحلي', ['كحلي', 'نيفي', 'navy']],
    ['بترولي', ['بترولي', 'بترول', 'petrol', 'teal']],
    ['سماوي', ['بيبي بلو', 'سماوي', 'لبني', 'sky', 'baby blue']],
    ['تركوازي', ['تركواز', 'تيفاني', 'turquoise', 'cyan']],
    ['جينز', ['جينز', 'دنيم', 'denim']],
    ['أزرق', ['ازرق', 'بلو', 'blue']],
    ['نبيتي', ['نبيتي', 'عنابي', 'بوردو', 'برجندي', 'burgundy', 'maroon', 'wine']],
    ['أحمر', ['احمر', 'ريد', 'red']],
    ['كشمير', ['كشمير', 'كشميري', 'روز', 'rose', 'mauve']],
    ['فوشيا', ['فوشيا', 'ماجنتا', 'fuchsia', 'magenta']],
    ['وردي', ['بينك', 'وردي', 'بمبي', 'زهري', 'pink']],
    ['سيمون', ['سيمون', 'خوخي', 'سالمون', 'peach', 'salmon', 'coral']],
    ['زيتي', ['زيتي', 'زيتوني', 'كاكي', 'olive', 'khaki']],
    ['مينت', ['مينت', 'نعناعي', 'فسدقي', 'فستقي', 'mint', 'pistachio']],
    ['أخضر', ['اخضر', 'زمردي', 'جرين', 'green', 'emerald']],
    ['مسطردة', ['مسطرده', 'خردلي', 'مسترده', 'mustard']],
    ['ذهبي', ['ذهبي', 'دهبي', 'جولد', 'gold']],
    ['أصفر', ['اصفر', 'لموني', 'ليموني', 'yellow']],
    ['برتقالي', ['برتقالي', 'اورانج', 'طوبي', 'نحاسي', 'orange', 'rust']],
    ['لافندر', ['لافندر', 'ليلاك', 'lavender', 'lilac']],
    ['موف', ['موف', 'بنفسجي', 'باذنجاني', 'purple', 'violet']]
  ];
  function normalizeColorKey(name) {
    return String(name || '').trim().toLowerCase()
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[ً-ٰٟ]/g, '').replace(/\s+/g, ' ');
  }
  function canonicalColorFamily(name) {
    const n = normalizeColorKey(name);
    if (!n) return '';
    for (const [family, keys] of COLOR_FAMILIES) {
      if (keys.some(k => n === k || n.includes(k))) return family;
    }
    return '';
  }

  // اسم العرض: لو اسم المنتج كود بس (أرقام/حروف لاتيني من غير عربي)
  // نعرض القسم + «موديل الكود» قدام الزبون، والاسم الأصلي يفضل في الطلب
  function productDisplayName(prod) {
    const name = String((prod && prod.name) || '').trim();
    if (!name) return 'منتج';
    const hasArabic = /[؀-ۿ]/.test(name);
    if (hasArabic) return name;
    const cat = String((prod && prod.category) || '').trim();
    const genericCat = !cat || ['عام', 'general', 'أخرى', 'الكل', 'غير مصنف'].includes(cat.toLowerCase());
    return genericCat ? `موديل ${name}` : `${cat} — موديل ${name}`;
  }

  // 🎛️ فلترة بالمقاس واللون والسعر، شغالة مع الأقسام والبحث
  function productFilterValues() {
    const sizes = new Set();
    const colors = new Set();
    let minPrice = null, maxPrice = null;
    getStoreVisibleProducts().forEach(prod => {
      (Array.isArray(prod.sizes) ? prod.sizes : []).forEach(sz => { if (sz) sizes.add(String(sz).trim()); });
      (Array.isArray(prod.colors) ? prod.colors : []).forEach(c => {
        const name = typeof c === 'string' ? c : (c && c.name) || '';
        const family = canonicalColorFamily(name);
        if (family) colors.add(family);
      });
      const price = Number(prod.price || 0);
      if (price > 0) {
        minPrice = minPrice === null ? price : Math.min(minPrice, price);
        maxPrice = maxPrice === null ? price : Math.max(maxPrice, price);
      }
    });
    const sizeSort = (a, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return String(a).localeCompare(String(b), 'ar');
    };
    return {
      sizes: Array.from(sizes).sort(sizeSort),
      colors: Array.from(colors).sort((a, b) => a.localeCompare(b, 'ar')),
      minPrice, maxPrice
    };
  }
  function renderFilterOptions() {
    const sizeSel = document.getElementById('filter-size');
    const colorSel = document.getElementById('filter-color');
    if (!sizeSel && !colorSel) return;
    const vals = productFilterValues();
    const fill = (sel, items, allLabel, current) => {
      if (!sel) return;
      const sig = items.join('|');
      if (sel.dataset.sig === sig) { sel.value = current || ''; return; }
      sel.dataset.sig = sig;
      sel.innerHTML = `<option value="">${allLabel}</option>` + items.map(v =>
        `<option value="${escapeHTML(v)}">${escapeHTML(v)}</option>`).join('');
      sel.value = items.includes(current) ? current : '';
      if (!items.includes(current)) {
        if (sel.id === 'filter-size') state.productFilters.size = '';
        if (sel.id === 'filter-color') state.productFilters.color = '';
      }
    };
    fill(sizeSel, vals.sizes, 'كل المقاسات', state.productFilters.size);
    fill(colorSel, vals.colors, 'كل الألوان', state.productFilters.color);
    const minInp = document.getElementById('filter-price-min');
    const maxInp = document.getElementById('filter-price-max');
    if (minInp && vals.minPrice !== null) minInp.placeholder = `من ${vals.minPrice}`;
    if (maxInp && vals.maxPrice !== null) maxInp.placeholder = `إلى ${vals.maxPrice}`;
    updateFilterClearBtn();
  }
  function hasActiveProductFilters() {
    const f = state.productFilters || {};
    return Boolean(f.size || f.color || f.priceMin !== '' && f.priceMin != null && f.priceMin !== undefined && String(f.priceMin) !== '' || String(f.priceMax ?? '') !== '');
  }
  function updateFilterClearBtn() {
    const btn = document.getElementById('filter-clear');
    if (!btn) return;
    const active = hasActiveProductFilters();
    btn.classList.toggle('hidden', !active);
    btn.classList.toggle('flex', active);
  }
  let _filterTimer = null;
  function handleProductFilter() {
    const sizeSel = document.getElementById('filter-size');
    const colorSel = document.getElementById('filter-color');
    const minInp = document.getElementById('filter-price-min');
    const maxInp = document.getElementById('filter-price-max');
    state.productFilters = {
      size: sizeSel ? sizeSel.value : '',
      color: colorSel ? colorSel.value : '',
      priceMin: minInp ? minInp.value : '',
      priceMax: maxInp ? maxInp.value : ''
    };
    updateFilterClearBtn();
    clearTimeout(_filterTimer);
    _filterTimer = setTimeout(() => renderProductsGrid(), 150);
  }
  function clearProductFilters() {
    state.productFilters = { size: '', color: '', priceMin: '', priceMax: '' };
    ['filter-size', 'filter-color', 'filter-price-min', 'filter-price-max'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    updateFilterClearBtn();
    renderProductsGrid();
  }
  function applyProductFilters(list) {
    const f = state.productFilters || {};
    let out = list;
    if (f.size) {
      out = out.filter(prod => (Array.isArray(prod.sizes) ? prod.sizes : []).some(sz => String(sz).trim() === f.size));
    }
    if (f.color) {
      out = out.filter(prod => (Array.isArray(prod.colors) ? prod.colors : []).some(c =>
        canonicalColorFamily(typeof c === 'string' ? c : (c && c.name) || '') === f.color));
    }
    const min = f.priceMin === '' || f.priceMin == null ? null : Number(f.priceMin);
    const max = f.priceMax === '' || f.priceMax == null ? null : Number(f.priceMax);
    if ((min !== null && !isNaN(min)) || (max !== null && !isNaN(max))) {
      out = out.filter(prod => {
        const price = (typeof getEffectivePrice === 'function') ? getEffectivePrice(prod) : Number(prod.price || 0);
        if (min !== null && !isNaN(min) && price < min) return false;
        if (max !== null && !isNaN(max) && price > max) return false;
        return true;
      });
    }
    return out;
  }

  function switchTestimonialsTab(tab) {
    state.activeTestimonialsTab = tab;
    const tBtn = document.getElementById('testi-tab-text');
    const iBtn = document.getElementById('testi-tab-images');
    if (tBtn) tBtn.className = `px-4 py-2 rounded-xl text-xs sm:text-sm transition ${tab === 'text' ? 'font-extrabold bg-emerald-600 text-white' : 'font-bold text-slate-600 hover:text-slate-900'}`;
    if (iBtn) iBtn.className = `px-4 py-2 rounded-xl text-xs sm:text-sm transition ${tab === 'image' ? 'font-extrabold bg-emerald-600 text-white' : 'font-bold text-slate-600 hover:text-slate-900'}`;
    renderTestimonials();
  }

  function renderTestimonials() {
    const grid = document.getElementById('testimonials-grid');
    if (!grid) return;
    const texts = state.testimonials.filter(t => t.type !== 'image');
    const images = state.testimonials.filter(t => t.type === 'image');
    const tc = document.getElementById('testi-text-count');
    const ic = document.getElementById('testi-img-count');
    if (tc) tc.textContent = texts.length;
    if (ic) ic.textContent = images.length;

    // مفيش آراء خالص؟ القسم وروابطه يتخفوا بدل «آراء (0)» قدام الزبون
    const hasTestimonials = texts.length + images.length > 0;
    const section = document.getElementById('testimonials-section');
    if (section) section.classList.toggle('hidden', !hasTestimonials);
    document.querySelectorAll('[data-testimonials-link]').forEach(el => el.classList.toggle('hidden', !hasTestimonials));
    const navGrid = document.getElementById('mobile-bottom-nav-grid');
    if (navGrid) {
      navGrid.classList.toggle('grid-cols-5', hasTestimonials);
      navGrid.classList.toggle('grid-cols-4', !hasTestimonials);
    }

    const list = state.activeTestimonialsTab === 'image' ? images : texts;
    if (!list.length) {
      grid.innerHTML = `<div class="col-span-full text-center py-8 text-xs sm:text-sm text-slate-400 font-bold">${state.activeTestimonialsTab === 'image' ? 'لا توجد صور آراء عملاء مضافة حالياً' : 'لا توجد آراء نصية مضافة حالياً'}</div>`;
      return;
    }

    if (state.activeTestimonialsTab === 'image') {
      grid.innerHTML = list.map((item, idx) => `
        <div class="relative rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-2.5 shadow-xs flex flex-col gap-2">
          <span class="absolute top-4 right-4 z-10 px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-black shadow">#${idx + 1}</span>
          <div class="aspect-[4/3] rounded-xl overflow-hidden bg-white border border-slate-200">
            <img src="${escapeHTML(item.imageUrl || '')}" onerror="handleImgError(this, 'رأي عميل #${idx + 1}')" class="w-full h-full object-cover" loading="lazy" />
          </div>
          ${item.caption ? `<div class="text-xs font-bold text-slate-700 text-center px-1">${escapeHTML(item.caption)}</div>` : ''}
        </div>`).join('');
    } else {
      grid.innerHTML = list.map((item, idx) => `
        <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <span class="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-black">#${idx + 1}</span>
            <span class="text-amber-400 text-xs">${'★'.repeat(Number(item.rating || 5))}${'☆'.repeat(5 - Number(item.rating || 5))}</span>
          </div>
          <p class="text-xs sm:text-sm text-slate-700 leading-relaxed flex-1">"${escapeHTML(item.text || '')}"</p>
          <div class="text-xs font-extrabold text-slate-900 pt-2 border-t border-slate-200/80">— ${escapeHTML(item.name || 'عميل')}</div>
        </div>`).join('');
    }
  }

  function loadCustomerProfile() {
    try {
      const raw = localStorage.getItem('bayan_customer_profile_' + state.shopId);
      if (raw) state.customerProfile = JSON.parse(raw);
    } catch (_) { }
  }

  function saveCustomerProfile(profile) {
    const prev = state.customerProfile || {};
    // هوية العميل على السيرفر ما تضيعش لما النموذج يحفظ الاسم والرقم بس.
    if (profile && prev.customerId && normalizePhoneDigits(profile.phone1) === normalizePhoneDigits(prev.phone1)) {
      profile = { ...profile, customerId: prev.customerId, customerSecret: prev.customerSecret || profile.customerSecret || '' };
    }
    state.customerProfile = profile;
    try {
      localStorage.setItem('bayan_customer_profile_' + state.shopId, JSON.stringify(profile));
      if (typeof BayanIDB !== 'undefined') BayanIDB.setSetting('customer_profile', profile);
    } catch (_) { }
  }

  // نموذجا الطلب (السريع والسلة) يشاركوا بيانات العميل: اللي اتكتب في واحد
  // يظهر في التاني بدل ما الزبون يكتبه مرتين ويتلخبط بينهم
  function syncCustomerForms(fromPrefix, toPrefix) {
    ['name', 'phone', 'alt-phone', 'address', 'gov', 'payment'].forEach(field => {
      const from = document.getElementById(`${fromPrefix}-${field}`);
      const to = document.getElementById(`${toPrefix}-${field}`);
      if (from && to && from.value) to.value = from.value;
    });
  }

  function autofillCustomerForm(prefix) {
    const p = state.customerProfile;
    if (!p) return;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el && v && !el.value) el.value = v; };
    setVal(`${prefix}-name`, p.name);
    setVal(`${prefix}-phone`, p.phone1);
    setVal(`${prefix}-alt-phone`, p.phone2);
    setVal(`${prefix}-address`, p.address);
    const govEl = document.getElementById(`${prefix}-gov`);
    if (govEl && p.govId && state.shippingRates.some(r => r.id === p.govId)) govEl.value = p.govId;
    else if (govEl && p.city) {
      const rate = state.shippingRates.find(r => String(r.name || '').trim() === String(p.city).trim());
      if (rate) govEl.value = rate.id;
    }
    const payEl = document.getElementById(`${prefix}-payment`);
    if (payEl && p.paymentMethod && Array.from(payEl.options || []).some(o => o.value === p.paymentMethod)) payEl.value = p.paymentMethod;
  }


  // «طلباتي»: الأصل على السيرفر تحت سجل العميل، والجهاز نسخة سريعة بس بكود التتبع السري ورقمه،
  // فيفتح القسم يلاقي طلباته جاهزة ومحدثة لحظياً من غير نسخ كود أو بحث.
  // البحث بالرقم لوحده ما بيفتحش طلبات حد: لازم الكود السري المحفوظ هنا.
  function myOrdersStorageKey() { return 'bayan_my_orders_' + state.shopId; }
  function loadMyOrders() {
    try {
      const list = JSON.parse(localStorage.getItem(myOrdersStorageKey()) || '[]');
      return Array.isArray(list) ? list.filter(o => o && (o.trackingCode || o.id)) : [];
    } catch (_) { return []; }
  }
  function saveMyOrders(list) {
    try { localStorage.setItem(myOrdersStorageKey(), JSON.stringify((list || []).slice(0, 50))); } catch (_) { }
  }
  function myOrderSnapshot(order, phoneOverride) {
    return {
      id: String(order.id || order.orderId || ''),
      orderNumber: order.orderNumber || order.id || order.orderId || '',
      trackingCode: order.trackingCode || order._trackingDocId || '',
      phone1: phoneOverride || order.phone1 || (state.customerProfile && state.customerProfile.phone1) || '',
      customerId: order.customerId || '',
      customerName: order.customerName || '', city: order.city || '',
      status: order.status || 'new', cancelRequestStatus: order.cancelRequestStatus || '',
      date: order.date || order.createdAt || '', createdAt: order.createdAt || order.date || '',
      discountAmount: order.discountAmount || 0,
      deliveryFee: order.deliveryFee ?? order.shippingFee ?? 0,
      shippingFee: order.shippingFee ?? order.deliveryFee ?? 0,
      grandTotal: order.grandTotal ?? order.total ?? 0,
      subtotal: order.subtotal || 0,
      isPrepaidShipping: Boolean(order.isPrepaidShipping),
      prepaidShipping: order.prepaidShipping || 0, codDueAmount: order.codDueAmount || 0,
      items: (Array.isArray(order.items) ? order.items : []).map(i => ({
        name: i.name || '', size: i.size || '', color: i.color || '',
        qty: Number(i.qty) || 1, price: Number(i.price || i.unitPrice) || 0
      })),
      savedAt: new Date().toISOString()
    };
  }
  function rememberMyOrder(order, phoneOverride) {
    if (!order || !(order.trackingCode || order._trackingDocId || order.id || order.orderId)) return;
    const snap = myOrderSnapshot(order, phoneOverride);
    const existing = loadMyOrders().find(o =>
      (snap.trackingCode && o.trackingCode === snap.trackingCode) ||
      (snap.id && String(o.id) === snap.id));
    if (existing && existing.savedAt) snap.savedAt = existing.savedAt;
    const list = loadMyOrders().filter(o =>
      !(snap.trackingCode && o.trackingCode === snap.trackingCode) &&
      !(snap.id && String(o.id) === snap.id));
    list.unshift(snap);
    saveMyOrders(list);
    if (snap.customerName || snap.phone1) {
      const prev = state.customerProfile || {};
      saveCustomerProfile({
        name: snap.customerName || prev.name || '',
        phone1: snap.phone1 || prev.phone1 || '',
        phone2: order.phone2 || prev.phone2 || '',
        address: order.address || prev.address || '',
        govId: prev.govId || '', city: snap.city || prev.city || '',
        paymentMethod: order.paymentMethod || prev.paymentMethod || '',
        customerId: order.customerId || prev.customerId || '',
        customerSecret: prev.customerSecret || ''
      });
    }
  }

  function handleSort(val) {
    state.sortBy = val;
    renderProductsGrid();
  }

  function resetStoreFilters() {
    state.activeCategory = 'الكل';
    state.activeSubCategory = 'الكل';
    state.searchQuery = '';
    state.sortBy = 'featured';
    const d = document.getElementById('desktop-search');
    const m = document.getElementById('mobile-search');
    const s = document.getElementById('sort-select');
    if (d) d.value = '';
    if (m) m.value = '';
    if (s) s.value = 'featured';
    state.productFilters = { size: '', color: '', priceMin: '', priceMax: '' };
    ['filter-size', 'filter-color', 'filter-price-min', 'filter-price-max'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    renderStorefront();
  }

  // 🧠 محرك التصنيف التلقائي الذكي (قسم رئيسي + قسم فرعي) لجميع الأنشطة التجارية
  function classifyProductSmart(p) {
    if (!p) return { main: 'عام', sub: '', icon: '🛍️' };
    if (p._smartCat) return p._smartCat;
    const rawCat = String(p.category || '').trim();
    const isGeneric = !rawCat || ['عام', 'general', 'أخرى', 'تشكيلة أزياء', 'الكل', 'غير مصنف'].includes(rawCat.toLowerCase());
    const n = normalizeArSearch(`${p.name || ''} ${rawCat}`);

    const rules = [
      // مشروبات وسوبر ماركت
      { main: 'المشروبات', sub: 'عصائر', icon: '🧃', keys: ['عصير', 'فرجلو', 'بيتي', 'جهينه', 'المراعي', 'عبور لاند', 'بيست', 'بيبو', 'فيو', 'مانجو', 'جوافه', 'تفاح', 'برتقال', 'كوكتيل', 'اناناس'] },
      { main: 'المشروبات', sub: 'مياه غازية وكانز', icon: '🥫', keys: ['بيبسي', 'كوكاكولا', 'كولا', 'سفن', 'ميرندا', 'ماريندا', 'شويبس', 'شوبسي', 'سبرايت', 'فانتا', 'كانز', 'كنز', 'تايجر', 'ريد بول', 'ستينج', 'فيروز', 'بريل', 'صودا'] },
      { main: 'المشروبات', sub: 'مياه ومشروبات ساخنة', icon: '☕', keys: ['مياه', 'ميه', 'شاي', 'قهوه', 'نسكافيه', 'كابتشينو', 'ينسون', 'نعناع', 'سحلب', 'كاكاو'] },
      { main: 'ألبان وأجبان', sub: 'ألبان وزبادي', icon: '🥛', keys: ['لبن', 'حليب', 'زبادي', 'رايب', 'كامل الدسم', 'خالي الدسم'] },
      { main: 'ألبان وأجبان', sub: 'أجبان', icon: '🧀', keys: ['جبنه', 'جبن', 'رومي', 'شيدر', 'موتزاريلا', 'فيتا', 'قشطه', 'زبده'] },
      { main: 'سناكس وحلويات', sub: 'شيبسي ومقرمشات', icon: '🍿', keys: ['شيبسي', 'بطاطس', 'دوريتوس', 'شيتوس', 'كرانشي', 'مقرمشات', 'فشار', 'سناكس'] },
      { main: 'سناكس وحلويات', sub: 'شوكولاتة وبسكويت', icon: '🍫', keys: ['شوكولاته', 'بسكويت', 'ويفر', 'كيك', 'مولتو', 'تودو', 'هوهوز', 'كادبوري', 'جلاكسي', 'اوريو'] },
      // أحذية وملابس وشنط
      { main: 'أحذية وكوتشيات', sub: 'كوتشيات وسنيكرز', icon: '👟', keys: ['كوتشي', 'كوتش', 'سنيكر', 'رياضي', 'نايك', 'اديداس', 'بوما', 'كونفرس', 'راننج'] },
      { main: 'أحذية وكوتشيات', sub: 'بوت وهاف بوت', icon: '🥾', keys: ['بوت', 'هاف بوت', 'هاف', 'شامواه'] },
      { main: 'أحذية وكوتشيات', sub: 'صنادل وشباشب', icon: '🩴', keys: ['صندل', 'شبشب', 'سليبر', 'كروكس', 'فلات', 'سابو', 'باليرينا'] },
      { main: 'أحذية وكوتشيات', sub: 'شوز كلاسيك', icon: '👞', keys: ['شوز', 'حذاء', 'جزمه', 'كلاسيك', 'لوفر', 'هيلز', 'كعب', 'سواريه'] },
      { main: 'شنط وإكسسوارات', sub: 'شنط', icon: '👜', keys: ['شنطه', 'حقيبه', 'باك', 'كروس', 'توت', 'كلاتش', 'باج'] },
      { main: 'شنط وإكسسوارات', sub: 'محافظ وأحزمة وساعات', icon: '⌚', keys: ['محفظه', 'حزام', 'ساعه', 'نظاره', 'كاب', 'طرحه', 'سكارف', 'شراب'] },
      { main: 'ملابس', sub: 'تيشرتات وقمصان', icon: '👕', keys: ['تيشرت', 'تي شيرت', 'قميص', 'بولو', 'بلوزه', 'توب', 'بدي'] },
      { main: 'ملابس', sub: 'بناطيل وجينز', icon: '👖', keys: ['بنطلون', 'جينز', 'شورت', 'ميلتون', 'سويت بانتس', 'ليجن', 'جيب', 'جيبه'] },
      { main: 'ملابس', sub: 'جاكيت وهودي', icon: '🧥', keys: ['جاكيت', 'هودي', 'سويت شيرت', 'بلوفر', 'كارديجان', 'فيست', 'معطف', 'بليزر'] },
      { main: 'ملابس', sub: 'فساتين وعبايات', icon: '👗', keys: ['فستان', 'دريس', 'عبايه', 'اسدال', 'طقم', 'بيجامه', 'ترنج'] },
      // موبايلات وتجميل
      { main: 'موبايلات وإكسسوارات', sub: 'شواحن وسماعات وجرابات', icon: '📱', keys: ['شاحن', 'كابل', 'سماعه', 'ايربودز', 'جراب', 'اسكرينه', 'باور بانك', 'موبايل'] },
      { main: 'تجميل وعطور', sub: 'عطور وميك أب وعناية', icon: '💄', keys: ['برفان', 'عطر', 'سبلاش', 'روج', 'ماسكرا', 'فاونديشن', 'كريم', 'شامبو', 'غسول', 'سيروم'] }
    ];

    for (const r of rules) {
      if (r.keys.some(k => n.includes(k))) {
        p._smartCat = { main: isGeneric ? r.main : rawCat, sub: r.sub, icon: r.icon };
        return p._smartCat;
      }
    }
    p._smartCat = { main: isGeneric ? 'عام' : rawCat, sub: '', icon: '🛍️' };
    return p._smartCat;
  }

  function buildSmartCategoryTree() {
    const tree = new Map();
    for (const p of getStoreVisibleProducts()) {
      const c = classifyProductSmart(p);
      if (!tree.has(c.main)) {
        tree.set(c.main, { name: c.main, icon: c.icon, count: 0, subs: new Map() });
      }
      const node = tree.get(c.main);
      node.count++;
      if (c.sub) {
        node.subs.set(c.sub, (node.subs.get(c.sub) || 0) + 1);
      }
    }
    return Array.from(tree.values()).sort((a, b) => b.count - a.count);
  }

  function selectSmartCategory(mainCat, subCat = 'الكل') {
    state.activeCategory = mainCat || 'الكل';
    state.activeSubCategory = subCat || 'الكل';
    renderProductsGrid();
    const drawer = document.getElementById('bayan-categories-drawer');
    if (drawer) drawer.remove();
    const sec = document.getElementById('catalog-section');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openCategoriesDrawer(expandedMain = '') {
    const old = document.getElementById('bayan-categories-drawer');
    if (old) old.remove();
    const tree = buildSmartCategoryTree();
    const activeMain = expandedMain || (state.activeCategory !== 'الكل' ? state.activeCategory : '');

    const modal = document.createElement('div');
    modal.id = 'bayan-categories-drawer';
    modal.className = 'fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4';
    modal.onclick = (ev) => { if (ev.target === modal) modal.remove(); };

    const cardsHtml = tree.map(cat => {
      const subsArr = Array.from(cat.subs.entries()).sort((a, b) => b[1] - a[1]);
      const isExpanded = activeMain === cat.name;
      return `
        <div class="rounded-2xl border ${isExpanded ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200 bg-white'} overflow-hidden transition">
          <button type="button" onclick="${subsArr.length ? `openCategoriesDrawer('${escapeHTML(cat.name)}')` : `selectSmartCategory('${escapeHTML(cat.name)}', 'الكل')`}"
            class="w-full flex items-center justify-between p-3.5 text-right cursor-pointer">
            <div class="flex items-center gap-2.5">
              <span class="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center text-lg">${cat.icon}</span>
              <div>
                <div class="text-sm font-black text-slate-900">${escapeHTML(cat.name)}</div>
                <div class="text-[11px] font-bold text-slate-500">${cat.count} منتج${subsArr.length ? ` • ${subsArr.length} تصنيفات فرعية` : ''}</div>
              </div>
            </div>
            <i class="fa-solid ${subsArr.length ? (isExpanded ? 'fa-chevron-up text-emerald-600' : 'fa-chevron-down text-slate-400') : 'fa-chevron-left text-slate-400'} text-xs"></i>
          </button>
          ${subsArr.length && isExpanded ? `
            <div class="px-3.5 pb-3.5 pt-1 flex flex-wrap gap-1.5 border-t border-emerald-100">
              <button type="button" onclick="selectSmartCategory('${escapeHTML(cat.name)}', 'الكل')"
                class="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-emerald-600 text-white cursor-pointer">
                عرض كل ${escapeHTML(cat.name)} (${cat.count})
              </button>
              ${subsArr.map(([subName, cnt]) => `
                <button type="button" onclick="selectSmartCategory('${escapeHTML(cat.name)}', '${escapeHTML(subName)}')"
                  class="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white border border-slate-200 hover:border-emerald-500 text-slate-800 cursor-pointer">
                  ${escapeHTML(subName)} (${cnt})
                </button>`).join('')}
            </div>` : ''}
        </div>`;
    }).join('');

    modal.innerHTML = `
      <div class="bg-slate-50 w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[82vh] flex flex-col overflow-hidden shadow-2xl">
        <div class="bg-white px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 class="text-base font-black text-slate-900">🗂️ تصفح الأقسام والتصنيفات</h3>
            <p class="text-[11px] font-bold text-slate-500">اختر القسم الرئيسي أو الفرعي للوصول السريع للمنتجات</p>
          </div>
          <button type="button" onclick="document.getElementById('bayan-categories-drawer').remove()" class="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 font-black cursor-pointer">✕</button>
        </div>
        <div class="p-4 space-y-2.5 overflow-y-auto flex-1">
          <button type="button" onclick="selectSmartCategory('الكل', 'الكل')" class="w-full py-2.5 px-4 rounded-xl text-white text-xs font-black flex items-center justify-between cursor-pointer shadow-md shadow-violet-300/50" style="background: linear-gradient(135deg, #7c3aed, #9333ea);">
            <span>🛍️ عرض جميع المنتجات</span>
            <span>${getStoreVisibleProducts().length} منتج</span>
          </button>
          ${cardsHtml}
        </div>
      </div>`;
    document.body.appendChild(modal);
  }

  function getApprovedReviews(prod) {
    return (prod && Array.isArray(prod.reviews) ? prod.reviews : []).filter(r => !r.status || r.status === 'approved');
  }

  function getProductAvgRating(prod) {
    const revs = getApprovedReviews(prod);
    if (!revs.length) return { avg: null, count: 0 };
    const sum = revs.reduce((acc, r) => acc + Number(r.rating || 5), 0);
    return { avg: (sum / revs.length).toFixed(1), count: revs.length };
  }

  function normalizeArSearch(str) {
    return String(str || '').toLowerCase()
      .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
      .replace(/[\u064B-\u065F\u0640]/g, '')
      .replace(/[-_/\\.،,;:()\[\]{}'"]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function compactSearch(str) { return normalizeArSearch(str).replace(/\s+/g, ''); }

  function getProductSearchHaystack(p) {
    if (!p) return '';
    if (p._searchIndex) return p._searchIndex;
    const colorNames = Array.isArray(p.colors) ? p.colors.map(c => (typeof c === 'string' ? c : (c && c.name) || '')).join(' ') : '';
    const sizeNames = Array.isArray(p.sizes) ? p.sizes.join(' ') : '';
    p._searchIndex = normalizeArSearch(`${p.name || ''} ${p.category || ''} ${p.code || ''} ${p.barcode || ''} ${p.description || ''} ${colorNames} ${sizeNames}`) + ' ' + compactSearch(p.name || '') + ' ' + compactSearch(p.code || '');
    return p._searchIndex;
  }

  function loadMoreProducts() {
    state.visibleCount = (Number(state.visibleCount) || 16) + 16;
    renderProductsGrid(true);
  }

  function renderProductsGrid(keepVisibleCount = false) {
    const loader = document.getElementById('products-loading-state');
    const grid = document.getElementById('products-grid');
    const empty = document.getElementById('empty-products-state');
    const countLabel = document.getElementById('products-count-label');
    if (!keepVisibleCount) state.visibleCount = 16;

    if (!state.productsLoaded) {
      if (loader) loader.classList.remove('hidden');
      if (grid) grid.classList.add('hidden');
      if (empty) empty.classList.add('hidden');
      return;
    }

    if (loader) loader.classList.add('hidden');

    let list = [...getStoreVisibleProducts()];

    if (state.activeCategory === '🔥 وصل حديثاً') {
      list = list.filter(p => Boolean(p.isNew));
    } else if (state.activeCategory !== 'الكل') {
      list = list.filter(p => {
        const sc = classifyProductSmart(p);
        return p.category === state.activeCategory || sc.main === state.activeCategory;
      });
    }
    if (state.activeSubCategory && state.activeSubCategory !== 'الكل') {
      list = list.filter(p => classifyProductSmart(p).sub === state.activeSubCategory);
    }
    list = applyProductFilters(list);

    let searchScores = null;
    if (state.searchQuery) {
      const normQ = normalizeArSearch(state.searchQuery);
      const tokens = normQ.split(' ').filter(Boolean);
      if (tokens.length) {
        searchScores = new Map();
        list = list.filter(p => {
          const hay = getProductSearchHaystack(p);
          if (!tokens.every(tok => hay.includes(tok))) return false;
          // 🎯 فهرسة وترتيب قوي: المطابقة التامة أولاً، ثم البداية، ثم الاحتواء
          const normName = normalizeArSearch(p.name || '');
          const normCode = normalizeArSearch(`${p.code || ''} ${p.barcode || ''}`);
          const normCat = normalizeArSearch(p.category || '');
          const compactQ = compactSearch(normQ);
          const compactName = compactSearch(normName);
          const compactCode = compactSearch(normCode);
          let score = 0;
          if (normName === normQ || compactName === compactQ) score += 10000;
          else if (normCode.trim() === normQ || compactCode === compactQ) score += 9500;
          else if (normName.startsWith(normQ) || compactName.startsWith(compactQ)) score += 8000;
          else if (normName.split(' ').some(w => w.startsWith(normQ))) score += 7000;
          else if (normName.includes(normQ) || compactName.includes(compactQ)) score += 5000;
          else if (normCode.includes(normQ)) score += 3000;
          else if (normCat.includes(normQ)) score += 1000;
          for (const tok of tokens) {
            if (normName === tok) score += 500;
            else if (normName.startsWith(tok)) score += 300;
            else if (normName.includes(tok)) score += 150;
            else if (normCat.includes(tok)) score += 50;
            else score += 10;
          }
          score += Math.max(0, 100 - normName.length);
          if (isProductAvailable(p)) score += 25;
          searchScores.set(p.id, score);
          return true;
        });
      }
    }

    if (searchScores && state.sortBy !== 'price-asc' && state.sortBy !== 'price-desc') {
      list.sort((a, b) => (searchScores.get(b.id) || 0) - (searchScores.get(a.id) || 0));
    } else if (state.sortBy === 'price-asc') list.sort((a, b) => a.price - b.price);
    else if (state.sortBy === 'price-desc') list.sort((a, b) => b.price - a.price);
    else if (state.sortBy === 'newest') list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    else list.sort((a, b) => ((isProductAvailable(b) ? 1 : 0) - (isProductAvailable(a) ? 1 : 0)) || ((b.featured ? 1 : 0) - (a.featured ? 1 : 0)));

    const totalMatches = list.length;
    const limit = Math.max(16, Number(state.visibleCount) || 16);
    const visibleList = list.slice(0, limit);

    if (countLabel) {
      countLabel.textContent = totalMatches > visibleList.length
        ? `عرض ${visibleList.length} من ${totalMatches} منتج`
        : `${totalMatches} منتج`;
    }

    let loadMoreWrap = document.getElementById('products-load-more-wrap');
    if (!loadMoreWrap && grid && grid.parentElement) {
      loadMoreWrap = document.createElement('div');
      loadMoreWrap.id = 'products-load-more-wrap';
      loadMoreWrap.className = 'mt-6 text-center';
      grid.insertAdjacentElement('afterend', loadMoreWrap);
    }

    if (!list.length) {
      grid.innerHTML = '';
      grid.classList.add('hidden');
      if (loadMoreWrap) loadMoreWrap.innerHTML = '';
      empty.classList.remove('hidden');
      const visibleBaseCount = getStoreVisibleProducts().length;
      const isFiltered = visibleBaseCount > 0 && (state.activeCategory !== 'الكل' || state.searchQuery || hasActiveProductFilters());
      document.getElementById('empty-products-title').textContent = isFiltered ? 'لا توجد منتجات مطابقة للبحث' : 'لا توجد منتجات متوفرة للعرض حالياً';
      document.getElementById('empty-products-subtitle').textContent = isFiltered ? 'جرب تغيير الفلتر أو البحث بكلمة أخرى' : 'تابعنا قريباً لتصفح أحدث الموديلات والعروض';
      document.getElementById('empty-reset-btn').classList.toggle('hidden', !isFiltered);
      return;
    }

    empty.classList.add('hidden');
    grid.classList.remove('hidden');

    const wishSet = new Set(state.wishlist.map(w => w.id));
    const showCardVars = !state.visibility || state.visibility.showCardVariants !== false;
    const showStockNums = state.settings.showStockCountToCustomers !== false && (!state.visibility || state.visibility.showStockCounts !== false);

    grid.innerHTML = visibleList.map(prod => {
      const discount = prod.oldPrice && prod.oldPrice > prod.price
        ? Math.round(((prod.oldPrice - prod.price) / prod.oldPrice) * 100)
        : 0;
      const img1 = (prod.images && prod.images[0]) || '';
      const img2 = (prod.images && prod.images[1]) || img1;
      const rating = getProductAvgRating(prod);
      const isWished = wishSet.has(prod.id);
      const outOfStock = !isProductAvailable(prod);
      const effTotal = getEffectiveTotalStock(prod);

      let cardVariantsHtml = '';
      if (showCardVars) {
        const visSizes = getVisibleSizesForProduct(prod, '');
        const visColors = getVisibleColorsForProduct(prod);
        const sizePills = visSizes.slice(0, 5).map(sz => {
          const szAvail = getSizeStockTotal(prod, sz, '') > 0;
          return `<span class="px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${szAvail ? 'bg-slate-50 border-slate-200 text-slate-700' : 'bg-rose-50/70 border-rose-200 text-rose-400 line-through'}">${escapeHTML(sz)}</span>`;
        }).join('');
        const extraSz = visSizes.length > 5 ? `<span class="text-[10px] font-bold text-slate-400">+${visSizes.length - 5}</span>` : '';

        const colorDots = visColors.slice(0, 6).map(c => {
          const colHex = resolveArabicColorHex(c.name, c.hex) || '#64748b';
          const colAvail = getColorStockTotal(prod, c.name) > 0;
          return `<span title="${escapeHTML(c.name)}${colAvail ? '' : ' (نفذ)'}" class="w-3.5 h-3.5 rounded-full border ${colAvail ? 'border-slate-300' : 'border-rose-300 opacity-35'} inline-block shrink-0" style="background:${escapeHTML(colHex)}"></span>`;
        }).join('');
        const extraCol = visColors.length > 6 ? `<span class="text-[10px] font-bold text-slate-400">+${visColors.length - 6}</span>` : '';

        if (visSizes.length || visColors.length) {
          cardVariantsHtml = `
            <div class="flex flex-wrap items-center justify-between gap-1.5 mb-2 min-h-[20px]">
              ${visSizes.length ? `<div class="flex flex-wrap items-center gap-1">${sizePills}${extraSz}</div>` : ''}
              ${visColors.length ? `<div class="flex items-center gap-1">${colorDots}${extraCol}</div>` : ''}
            </div>`;
        }
      }

      return `
        <article class="product-card group bg-white rounded-2xl sm:rounded-3xl border border-slate-200/90 overflow-hidden shadow-xs hover:shadow-xl hover:border-slate-300 transition-all duration-300 flex flex-col">
          <div onclick="openProductDetail('${escapeHTML(prod.id)}')" class="relative aspect-square bg-slate-100 overflow-hidden cursor-pointer">
            <img src="${escapeHTML(img1)}" onerror="handleImgError(this, '${escapeHTML(prod.name)}')" alt="${escapeHTML(prod.name)}" class="img-primary w-full h-full object-cover ${outOfStock ? 'grayscale opacity-80' : ''}" loading="lazy" />
            ${img2 !== img1 ? `<img src="${escapeHTML(img2)}" onerror="handleImgError(this, '${escapeHTML(prod.name)}')" alt="${escapeHTML(prod.name)}" class="img-secondary absolute inset-0 w-full h-full object-cover" loading="lazy" />` : ''}
            ${outOfStock ? `<div class="absolute inset-0 z-[5] bg-slate-900/45 flex items-center justify-center pointer-events-none"><span class="px-4 py-1.5 rounded-xl bg-rose-700 text-white text-sm sm:text-base font-black shadow-lg -rotate-6">نفد</span></div>` : ''}

            <div class="absolute top-2.5 right-2.5 flex flex-col gap-1.5 z-10">
              ${prod.isNew ? `<span class="px-2.5 py-0.5 rounded-lg bg-rose-500 text-white text-[11px] font-black shadow">جديد</span>` : ''}
              ${discount > 0 ? `<span class="px-2 py-0.5 rounded-lg bg-brand text-white text-[11px] font-black shadow">خصم ${discount}%</span>` : ''}
              ${prod.featured ? `<span class="px-2 py-0.5 rounded-lg bg-slate-900/90 text-white text-[10px] font-bold">الأكثر مبيعاً</span>` : ''}
              ${prod.badge ? `<span class="px-2 py-0.5 rounded-lg bg-emerald-700 text-white text-[10px] font-bold">${escapeHTML(prod.badge)}</span>` : ''}
              ${outOfStock ? `<span class="px-2 py-0.5 rounded-lg bg-rose-700 text-white text-[10px] font-bold">نفد</span>` : ''}
            </div>

            <button onclick="event.stopPropagation(); toggleWishlist('${escapeHTML(prod.id)}')" class="absolute top-2.5 left-2.5 z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/90 hover:bg-white shadow-sm flex items-center justify-center transition ${isWished ? 'text-brand' : 'text-slate-500'}" title="المفضلة">
              <i class="${isWished ? 'fa-solid' : 'fa-regular'} fa-heart text-sm"></i>
            </button>
          </div>

          <div class="p-3 sm:p-4 flex-1 flex flex-col">
            <div class="flex items-center justify-between text-[11px] text-slate-500 mb-1">
              <span class="truncate">${escapeHTML(prod.category)}</span>
              ${rating.count > 0 ? `<span class="flex items-center gap-0.5 text-amber-500 font-bold shrink-0"><i class="fa-solid fa-star text-[10px]"></i> ${rating.avg}</span>` : ''}
            </div>

            <h3 onclick="openProductDetail('${escapeHTML(prod.id)}')" class="text-xs sm:text-sm font-extrabold text-slate-900 line-clamp-2 leading-snug cursor-pointer hover:text-brand transition mb-1.5 min-h-[36px] sm:min-h-[40px]">
              ${escapeHTML(productDisplayName(prod))}
            </h3>

            ${cardVariantsHtml}

            <div class="flex items-center justify-between gap-2 mt-auto mb-3">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                <span class="text-sm sm:text-lg font-black text-brand whitespace-nowrap">${formatEGP(prod.price)}</span>
                ${prod.oldPrice > prod.price ? `<span class="text-[11px] sm:text-xs text-slate-400 line-through font-bold whitespace-nowrap">${formatEGP(prod.oldPrice)}</span>` : ''}
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                ${!outOfStock && showStockNums ? `<span class="hidden sm:inline-block text-[10px] font-extrabold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded whitespace-nowrap">متاح ${effTotal}</span>` : ''}
                <button onclick="quickAddToCart('${escapeHTML(prod.id)}')" ${outOfStock ? 'disabled' : ''} class="card-btn-cart w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-slate-100 hover:bg-slate-900 hover:text-white text-slate-700 flex items-center justify-center transition disabled:opacity-50 shrink-0" title="أضف للسلة" aria-label="أضف للسلة">
                  <i class="fa-solid fa-cart-plus text-sm"></i>
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <button onclick="openProductDetail('${escapeHTML(prod.id)}')" ${outOfStock ? 'disabled' : ''} class="w-full btn-brand h-10 sm:h-11 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50">
                <i class="fa-solid fa-bolt text-[11px]"></i>
                <span>اطلب الآن</span>
              </button>
              <div class="grid grid-cols-2 gap-1.5">
                <button onclick="shareProduct('${escapeHTML(prod.id)}', 'whatsapp')" class="card-btn-whatsapp h-10 rounded-xl bg-emerald-50 hover:bg-emerald-500 hover:text-white text-emerald-700 flex items-center justify-center gap-1.5 transition text-xs font-extrabold whitespace-nowrap" title="مشاركة على واتساب" aria-label="مشاركة على واتساب">
                  <i class="fa-brands fa-whatsapp text-base"></i><span>واتساب</span>
                </button>
                <button onclick="shareProduct('${escapeHTML(prod.id)}', 'facebook')" class="card-btn-facebook h-10 rounded-xl bg-blue-50 hover:bg-blue-600 hover:text-white text-blue-700 flex items-center justify-center gap-1.5 transition text-xs font-extrabold whitespace-nowrap" title="مشاركة على فيسبوك" aria-label="مشاركة على فيسبوك">
                  <i class="fa-brands fa-facebook-f text-sm"></i><span>فيسبوك</span>
                </button>
              </div>
            </div>
          </div>
        </article>`;
    }).join('');

    if (loadMoreWrap) {
      const remaining = totalMatches - visibleList.length;
      if (remaining > 0) {
        const pct = Math.min(100, Math.round((visibleList.length / totalMatches) * 100));
        loadMoreWrap.innerHTML = `
          <div class="inline-flex flex-col items-center gap-2.5 bg-white border border-slate-200 rounded-2xl px-5 py-4 shadow-xs max-w-sm w-full">
            <div class="text-xs font-bold text-slate-600">تم عرض <strong class="text-slate-900">${visibleList.length}</strong> من أصل <strong class="text-slate-900">${totalMatches}</strong> منتج</div>
            <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <div class="h-full bg-emerald-600 rounded-full transition-all" style="width:${pct}%"></div>
            </div>
            <button type="button" onclick="loadMoreProducts()" class="w-full py-2.5 px-5 rounded-xl bg-slate-900 hover:bg-emerald-600 text-white text-xs sm:text-sm font-black transition cursor-pointer">
              ⬇️ عرض المزيد من المنتجات (+${Math.min(16, remaining)})
            </button>
          </div>`;
      } else {
        loadMoreWrap.innerHTML = '';
      }
    }
    syncDynamicSeoMetadata(state.currentProduct && !document.getElementById('product-detail-modal')?.classList.contains('hidden') ? state.currentProduct : null);
  }

  function updateBadges() {
    const cartCount = state.cart.reduce((s, item) => s + Number(item.qty || 0), 0);
    const cb = document.getElementById('cart-badge');
    if (cb) cb.textContent = cartCount;
    const pdCartBadge = document.getElementById('pd-cart-badge');
    if (pdCartBadge) pdCartBadge.textContent = cartCount;
    const mobCartBadge = document.getElementById('mobile-nav-cart-badge');
    if (mobCartBadge) {
      mobCartBadge.textContent = cartCount;
      mobCartBadge.classList.toggle('hidden', cartCount === 0);
    }

    const wishCount = state.wishlist.length;
    const wb = document.getElementById('wishlist-badge');
    if (wb) {
      wb.textContent = wishCount;
      wb.classList.toggle('hidden', wishCount === 0);
    }
  }

  /* =========================================================================
   * 6. PRODUCT DETAIL MODAL & DIRECT COD ORDERING
   * ========================================================================= */
  // صورة اللون: مطابقة بالاسم بالضبط، وبعدها بصيغة موحدة، وبعدها بعيلة اللون
  // (مفتاح الصورة ممكن يكون «اسود» واللون المعروض «أسود» فالصورة ما كانتش بتتغير)
  function resolveColorImage(prod, colorName) {
    const map = (prod && prod.colorImages && typeof prod.colorImages === 'object') ? prod.colorImages : {};
    if (!colorName) return '';
    if (map[colorName]) return map[colorName];
    const targetKey = normalizeColorKey(colorName).replace(/\s+/g, '');
    const targetFamily = canonicalColorFamily(colorName);
    let familyMatch = '';
    for (const [key, url] of Object.entries(map)) {
      if (!url) continue;
      if (normalizeColorKey(key).replace(/\s+/g, '') === targetKey) return url;
      if (targetFamily && !familyMatch && canonicalColorFamily(key) === targetFamily) familyMatch = url;
    }
    return familyMatch;
  }

  // رابط المنتج يبان في شريط العنوان عشان يتنسخ ويتشارك ويتفتح على نفس المنتج
  function syncProductUrl(prodId) {
    if (state._fromPopState) return;
    try {
      const url = new URL(window.location.href);
      if (prodId) url.searchParams.set('prod', String(prodId));
      else url.searchParams.delete('prod');
      if (url.toString() !== window.location.href) {
        window.history.pushState({ prodId: prodId || null }, '', url.toString());
      }
    } catch (_) { }
  }

  function copyCurrentProductLink() {
    const prod = state.currentProduct;
    if (!prod) return;
    copyText(getProductShareUrl(prod), 'تم نسخ رابط المنتج');
  }

  function openProductDetail(productId) {
    const prod = state.products.find(p => p.id === productId);
    if (!prod) return;

    state.currentProduct = prod;
    state.pdSelectedColor = '';
    state.pdSelectedSize = '';
    ensureValidPdSelection(prod);
    state.pdSelectedTier = 1;
    state.pdActiveTab = 'desc';
    state.pdAppliedCoupon = null;

    document.getElementById('qo-coupon-input').value = '';
    document.getElementById('qo-coupon-msg').classList.add('hidden');
    document.getElementById('pd-size-guide').classList.add('hidden');
    document.getElementById('qo-payment').value = 'الدفع عند الاستلام';
    renderPaymentHint('qo-payment', 'qo-payment-hint');

    // Populate Governorates & Auto-fill saved customer data
    populateGovSelect('qo-gov');
    syncCustomerForms('cc', 'qo');
    autofillCustomerForm('qo');

    document.getElementById('pd-topbar-title').textContent = productDisplayName(prod);
    document.getElementById('pd-category').textContent = prod.category;
    document.getElementById('pd-title').textContent = productDisplayName(prod);
    document.getElementById('pd-price').textContent = formatEGP(getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize));

    const oldEl = document.getElementById('pd-old-price');
    const discBadge = document.getElementById('pd-discount-badge');
    if (prod.oldPrice && prod.oldPrice > prod.price) {
      oldEl.textContent = formatEGP(prod.oldPrice);
      oldEl.classList.remove('hidden');
      const pct = Math.round(((prod.oldPrice - prod.price) / prod.oldPrice) * 100);
      discBadge.textContent = `وفر ${pct}%`;
      discBadge.classList.remove('hidden');
    } else {
      oldEl.classList.add('hidden');
      discBadge.classList.add('hidden');
    }

    updatePdStockPill();

    const r = getProductAvgRating(prod);
    document.getElementById('pd-rating-summary').innerHTML = r.count > 0
      ? `<i class="fa-solid fa-star"></i><span>${r.avg}</span><span class="text-slate-400 font-semibold">(${r.count} تقييم)</span>`
      : `<span class="text-slate-400 font-semibold text-xs">لا توجد تقييمات بعد</span>`;

    const baseImgs = (prod.images && prod.images.length) ? prod.images : [''];
    // صور الألوان المربوطة تظهر في المصغرات كمان، من غير تكرار
    const colorImgs = Object.values((prod.colorImages && typeof prod.colorImages === 'object') ? prod.colorImages : {}).filter(Boolean);
    const imgs = [...new Set([...baseImgs, ...colorImgs])];
    const colorLinkedImg = resolveColorImage(prod, state.pdSelectedColor);
    const mainImg = document.getElementById('pd-main-img');
    mainImg.src = colorLinkedImg || imgs[0];
    mainImg.onerror = () => handleImgError(mainImg, prod.name);
    mainImg.style.cursor = 'zoom-in';
    mainImg.title = 'اضغط لتكبير الصورة';
    mainImg.onclick = () => openProductImageLightbox(mainImg.src, prod.name);

    const thumbsWrap = document.getElementById('pd-thumbnails');
    thumbsWrap.innerHTML = imgs.map((url) => `
      <button type="button" data-thumb-url="${escapeHTML(url)}" onclick="selectPdImage('${escapeHTML(url)}', this)" class="pd-thumb w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border-2 shrink-0 transition ${url === mainImg.src ? 'border-brand' : 'border-slate-200 opacity-75 hover:opacity-100'}">
        <img src="${escapeHTML(url)}" onerror="handleImgError(this, '${escapeHTML(prod.name)}')" class="w-full h-full object-cover" />
      </button>`).join('');

    const waClean = String(state.settings.whatsappNumber || '').replace(/\D/g, '');
    const qoWaBtn = document.getElementById('qo-whatsapp-btn');
    if (qoWaBtn) qoWaBtn.classList.toggle('hidden', !waClean);

    renderPdVariants();
    renderPdOfferTiers();
    renderPdWishlistBtn();
    renderPdTabContent();
    recalcQuickOrderSummary();

    const modal = document.getElementById('product-detail-modal');
    modal.classList.remove('hidden');
    modal.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    syncProductUrl(prod.id);
    syncDynamicSeoMetadata(prod);
  }

  function closeProductDetail() {
    try {
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onModalClosed === 'function') {
        window.BayanAbandonedCartTracker.onModalClosed();
      }
    } catch (_) { }
    document.getElementById('product-detail-modal').classList.add('hidden');
    document.body.style.overflow = '';
    if (!state._fromPopState) syncProductUrl(null);
    syncDynamicSeoMetadata(null);
  }

  function selectPdImage(url, btn) {
    const mainImg = document.getElementById('pd-main-img');
    mainImg.src = url;
    mainImg.onerror = () => handleImgError(mainImg, state.currentProduct?.name);
    mainImg.onclick = () => openProductImageLightbox(mainImg.src, state.currentProduct?.name || '');
    document.querySelectorAll('.pd-thumb').forEach(b => {
      b.classList.remove('border-brand');
      b.classList.add('border-slate-200', 'opacity-75');
    });
    btn.classList.add('border-brand');
    btn.classList.remove('border-slate-200', 'opacity-75');
  }

  function closeProductImageLightbox() {
    const lb = document.getElementById('bayan-img-lightbox');
    if (lb) {
      lb.style.display = 'none';
      lb.classList.add('hidden');
    }
  }

  function openProductImageLightbox(imgSrc, caption) {
    if (!imgSrc) return;
    let lb = document.getElementById('bayan-img-lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'bayan-img-lightbox';
      lb.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(15,23,42,0.92);backdrop-filter:blur(6px);display:none;flex-direction:column;align-items:center;justify-content:center;padding:16px;';
      lb.onclick = (e) => { if (e.target === lb) closeProductImageLightbox(); };
      lb.innerHTML = `
        <button id="bayan-img-lightbox-close" type="button" aria-label="إغلاق الصورة"
          style="position:fixed;top:18px;left:18px;width:44px;height:44px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:rgba(255,255,255,0.14);color:#fff;font-size:20px;font-weight:900;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:1000000;">✕</button>
        <img id="bayan-img-lightbox-pic" src="" alt="" style="max-width:94vw;max-height:82vh;object-fit:contain;border-radius:16px;box-shadow:0 20px 60px rgba(0,0,0,0.6);background:#fff;" />
        <div id="bayan-img-lightbox-cap" style="color:#f8fafc;font-weight:800;font-size:14px;margin-top:12px;text-align:center;"></div>
      `;
      document.body.appendChild(lb);
      const closeBtn = document.getElementById('bayan-img-lightbox-close');
      if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeProductImageLightbox(); });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && lb && lb.style.display !== 'none') {
          closeProductImageLightbox();
        }
      });
    }
    const pic = document.getElementById('bayan-img-lightbox-pic');
    const cap = document.getElementById('bayan-img-lightbox-cap');
    if (pic) pic.src = imgSrc;
    if (cap) cap.textContent = caption || '';
    lb.classList.remove('hidden');
    lb.style.display = 'flex';
  }

  function resolveArabicColorHex(name, explicitHex) {
    if (explicitHex && /^#[0-9a-f]{3,8}$/i.test(String(explicitHex).trim()) && String(explicitHex).trim().toLowerCase() !== '#111827') {
      return String(explicitHex).trim();
    }
    const n = String(name || '').trim().toLowerCase()
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
    if (!n) return '';
    const map = [
      [['اسود', 'سوداء', 'بلاك', 'black'], '#111827'],
      [['اوف وايت', 'اوفوايت', 'off white', 'offwhite', 'كريمي', 'سكري'], '#f5f0e6'],
      [['ابيض', 'بيضاء', 'وايت', 'white'], '#ffffff'],
      [['كافيه', 'كافى', 'لاتيه', 'موكا', 'كابتشينو', 'cafe', 'coffee', 'mocha'], '#8b6b4c'],
      [['جملي', 'كاميل', 'هافان', 'عسلي', 'camel', 'tan'], '#c19a6b'],
      [['بني', 'بنى', 'شوكولاته', 'كاكاو', 'brown', 'chocolate'], '#5c3a21'],
      [['بيج', 'شامبين', 'رملي', 'beige', 'sand', 'nude'], '#dfc9a6'],
      [['رمادي', 'رصاصي', 'جراي', 'فيراني', 'سيلفر', 'فضي', 'gray', 'grey', 'silver'], '#64748b'],
      [['كحلي', 'نيفي', 'navy'], '#1e3a5f'],
      [['بترولي', 'بترول', 'petrol', 'teal'], '#0f5c6e'],
      [['بيبي بلو', 'سماوي', 'لبني', 'sky', 'baby blue'], '#7dd3fc'],
      [['تركواز', 'تيفاني', 'turquoise', 'cyan'], '#14b8a6'],
      [['جينز', 'دنيم', 'denim'], '#3b6ea5'],
      [['ازرق', 'بلو', 'blue'], '#2563eb'],
      [['نبيتي', 'عنابي', 'بوردو', 'برجندي', 'burgundy', 'maroon', 'wine'], '#7f1d1d'],
      [['احمر', 'ريد', 'red'], '#dc2626'],
      [['كشمير', 'كشميري', 'روز', 'rose', 'mauve'], '#c08497'],
      [['فوشيا', 'ماجنتا', 'fuchsia', 'magenta'], '#d946ef'],
      [['بينك', 'وردي', 'بمبي', 'زهري', 'pink'], '#f472b6'],
      [['سيمون', 'خوخي', 'سالمون', 'peach', 'salmon', 'coral'], '#fb923c'],
      [['زيتي', 'زيتوني', 'كاكي', 'olive', 'khaki'], '#556b2f'],
      [['مينت', 'نعناعي', 'فسدقي', 'فستقي', 'mint', 'pistachio'], '#6ee7b7'],
      [['اخضر', 'زمردي', 'جرين', 'green', 'emerald'], '#16a34a'],
      [['مسطرده', 'خردلي', 'مسترده', 'mustard'], '#ca8a04'],
      [['ذهبي', 'دهبي', 'جولد', 'gold'], '#d4af37'],
      [['اصفر', 'لموني', 'ليموني', 'yellow'], '#eab308'],
      [['برتقالي', 'اورانج', 'طوبي', 'نحاسي', 'orange', 'rust'], '#ea580c'],
      [['لافندر', 'ليلاك', 'lavender', 'lilac'], '#c4b5fd'],
      [['موف', 'بنفسجي', 'باذنجاني', 'purple', 'violet'], '#7c3aed']
    ];
    for (const [keys, hex] of map) {
      if (keys.some(k => n.includes(k))) return hex;
    }
    return '';
  }

  function renderPdVariants() {
    const prod = state.currentProduct;
    if (!prod) return;

    const showStockNums = state.settings.showStockCountToCustomers !== false && (!state.visibility || state.visibility.showStockCounts !== false);
    const colorsMode = (state.visibility && state.visibility.colorsMode) || 'all';
    const sizesMode = (state.visibility && state.visibility.sizesMode) || 'all';

    const colorsWrap = document.getElementById('pd-colors-wrap');
    const allColors = prod.colors || [];
    const colors = getVisibleColorsForProduct(prod);
    if (!allColors.length) {
      colorsWrap.classList.add('hidden');
    } else if (!colors.length) {
      colorsWrap.classList.remove('hidden');
      document.getElementById('pd-selected-color-name').textContent = 'غير متاح';
      document.getElementById('pd-colors-list').innerHTML = `<span class="text-xs font-bold text-rose-600 bg-rose-50 px-3 py-1.5 rounded-xl border border-rose-200">${colorsMode === 'available' ? 'لا توجد ألوان متوفرة حالياً' : 'جميع الألوان متوفرة'}</span>`;
    } else {
      colorsWrap.classList.remove('hidden');
      document.getElementById('pd-selected-color-name').textContent = state.pdSelectedColor;
      document.getElementById('pd-colors-list').innerHTML = colors.map(c => {
        const active = state.pdSelectedColor === c.name;
        const swatchHex = resolveArabicColorHex(c.name, c.hex);
        const colStock = getColorStockTotal(prod, c.name);
        const outOfCol = colStock <= 0;
        const dotHtml = swatchHex
          ? `<span class="w-4 h-4 rounded-full border ${active ? 'border-white/90' : 'border-slate-300'} shadow-inner shrink-0" style="background:${escapeHTML(swatchHex)}"></span>`
          : '';
        const qtyBadge = (showStockNums && prod.variantsStock && Object.keys(prod.variantsStock).length > 0)
          ? `<span class="text-[10px] font-black px-1.5 py-0.5 rounded ${active ? 'bg-white/20 text-white' : (outOfCol ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-600')}">${colStock}</span>`
          : '';
        return `
          <button type="button" onclick="selectPdColor('${escapeHTML(c.name)}')" class="flex items-center gap-2 px-3 py-1.5 rounded-xl border-2 text-xs font-bold transition ${outOfCol && colorsMode === 'all' ? 'opacity-55 border-slate-200 bg-slate-50 text-slate-400' : (active ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-400 hover:bg-emerald-50')
          }">
            ${dotHtml}
            <span class="${outOfCol && colorsMode === 'all' ? 'line-through' : ''}">${escapeHTML(c.name)}</span>
            ${qtyBadge}
          </button>`;
      }).join('');
    }

    const sizesWrap = document.getElementById('pd-sizes-wrap');
    const allSizes = prod.sizes || [];
    const sizes = getVisibleSizesForProduct(prod, state.pdSelectedColor);
    if (!allSizes.length) {
      sizesWrap.classList.add('hidden');
    } else if (!sizes.length) {
      sizesWrap.classList.remove('hidden');
      document.getElementById('pd-selected-size-name').textContent = 'غير متاح';
      document.getElementById('pd-sizes-list').innerHTML = `<span class="text-xs font-bold text-rose-600 bg-rose-50 px-3 py-1.5 rounded-xl border border-rose-200">${sizesMode === 'available' ? 'لا توجد مقاسات متوفرة لهذا اللون' : 'جميع المقاسات متوفرة'}</span>`;
    } else {
      sizesWrap.classList.remove('hidden');
      document.getElementById('pd-selected-size-name').textContent = state.pdSelectedSize;
      document.getElementById('pd-sizes-list').innerHTML = sizes.map(sz => {
        const active = state.pdSelectedSize === sz;
        const szStock = getSizeStockTotal(prod, sz, state.pdSelectedColor);
        const outOfSz = szStock <= 0;
        const qtyTag = (showStockNums && prod.variantsStock && Object.keys(prod.variantsStock).length > 0)
          ? `<span class="mr-1 text-[10px] font-black ${outOfSz ? 'text-rose-400' : 'text-emerald-700'}">(${szStock})</span>`
          : '';
        return `
          <button type="button" ${outOfSz ? 'disabled' : `onclick="selectPdSize('${escapeHTML(sz)}')"`} class="min-w-[46px] px-3 py-2 rounded-xl border-2 text-xs sm:text-sm font-extrabold transition ${outOfSz ? 'border-slate-100 bg-slate-100 text-slate-400 line-through cursor-not-allowed' : (active ? 'border-brand bg-rose-50 text-brand' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400')
          }">
            ${escapeHTML(sz)}${qtyTag}
          </button>`;
      }).join('');
    }
  }

  function updatePdStockPill() {
    const prod = state.currentProduct;
    const stockPill = document.getElementById('pd-stock-pill');
    if (!prod || !stockPill) return;
    const showStockNum = state.settings.showStockCountToCustomers !== false && (!state.visibility || state.visibility.showStockCounts !== false);
    const effAvailNow = getAvailableStockForSelection(prod, state.pdSelectedColor, state.pdSelectedSize);
    if (effAvailNow > 5) {
      stockPill.className = 'mr-auto px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700';
      stockPill.innerHTML = showStockNum
        ? `<i class="fa-solid fa-check ml-1"></i>متوفر (${effAvailNow} قطعة)`
        : `<i class="fa-solid fa-check ml-1"></i>متوفر بالمخزون`;
    } else if (effAvailNow > 0) {
      stockPill.className = 'mr-auto px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-700';
      stockPill.innerHTML = showStockNum
        ? `<i class="fa-solid fa-fire ml-1"></i>باقي ${effAvailNow} قطع فقط!`
        : `<i class="fa-solid fa-check ml-1"></i>متوفر بكمية محدودة`;
    } else {
      stockPill.className = 'mr-auto px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-700';
      stockPill.innerHTML = (Number(prod.dailySalesLimit || 0) > 0 && Number(prod.stock || 0) > 0)
        ? 'اكتمل الحد اليومي — متاح غداً'
        : 'نفذت الكمية';
    }
    const submitBtn = document.querySelector('#pd-quick-order-form button[type="submit"], #qo-submit-btn');
    if (submitBtn) {
      submitBtn.disabled = effAvailNow <= 0;
      submitBtn.classList.toggle('opacity-50', effAvailNow <= 0);
      submitBtn.classList.toggle('cursor-not-allowed', effAvailNow <= 0);
    }
  }

  function selectPdColor(name) {
    state.pdSelectedColor = name;
    const prod = state.currentProduct;
    if (prod) {
      const visSizes = getVisibleSizesForProduct(prod, name);
      if (!visSizes.includes(state.pdSelectedSize) || getSizeStockTotal(prod, state.pdSelectedSize, name) <= 0) {
        const firstAvail = visSizes.find(sz => getSizeStockTotal(prod, sz, name) > 0);
        if (firstAvail) state.pdSelectedSize = firstAvail;
        else if (visSizes.length) state.pdSelectedSize = visSizes[0];
      }
      const linkedImg = resolveColorImage(prod, name);
      const mainImg = document.getElementById('pd-main-img');
      if (mainImg) {
        // لو اللون مالوش صورة مربوطة نرجع للصورة الأساسية بدل صورة اللون اللي قبله
        mainImg.src = linkedImg || (prod.images && prod.images[0]) || '';
        mainImg.onerror = () => handleImgError(mainImg, prod.name);
        mainImg.onclick = () => openProductImageLightbox(mainImg.src, prod.name || '');
        document.querySelectorAll('.pd-thumb').forEach(b => {
          const active = b.dataset.thumbUrl === mainImg.src;
          b.classList.toggle('border-brand', active);
          b.classList.toggle('border-slate-200', !active);
          b.classList.toggle('opacity-75', !active);
        });
      }
      const priceEl = document.getElementById('pd-price');
      if (priceEl) {
        priceEl.textContent = formatEGP(getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize));
      }
    }
    renderPdVariants();
    updatePdStockPill();
    renderPdOfferTiers();
    recalcQuickOrderSummary();
  }

  function selectPdSize(sz) {
    state.pdSelectedSize = sz;
    if (state.currentProduct) {
      const priceEl = document.getElementById('pd-price');
      if (priceEl) {
        priceEl.textContent = formatEGP(getEffectivePrice(state.currentProduct, state.pdSelectedColor, state.pdSelectedSize));
      }
    }
    renderPdVariants();
    updatePdStockPill();
    renderPdOfferTiers();
    recalcQuickOrderSummary();
  }

  function getAvailableStockForSelection(prod, color, size) {
    if (!prod || prod.inStock === false || prod.active === false || prod.isFrozen === true || prod.isDeleted === true) return 0;
    let avail = Math.max(0, Number(prod.stock ?? 0));
    const vs = prod.variantsStock;
    if (vs && typeof vs === 'object' && Object.keys(vs).length > 0) {
      const normSize = (size && size !== '-') ? String(size).trim() : 'موحد';
      const normColor = (color && color !== '-') ? String(color).trim() : 'قياسي';
      const exactKey = `${normSize}|${normColor}`;
      if (vs[exactKey] !== undefined) {
        avail = Math.max(0, Number(vs[exactKey]) || 0);
      } else if (color && !size) {
        const colorKeys = Object.keys(vs).filter(k => (k.split('|')[1] || '').trim() === normColor);
        avail = colorKeys.reduce((s, k) => s + Math.max(0, Number(vs[k]) || 0), 0);
      } else if (size && !color) {
        const sizeKeys = Object.keys(vs).filter(k => (k.split('|')[0] || '').trim() === normSize);
        avail = sizeKeys.reduce((s, k) => s + Math.max(0, Number(vs[k]) || 0), 0);
      } else {
        // إذا اختار العميل مقاساً ولوناً معاً غير موجودين في variantsStock، فهذا المزيج غير متوفر (0) وليس الرصيد الإجمالي!
        avail = 0;
      }
    }
    // 📅 تطبيق الحد الأقصى للبيع اليومي (Daily Sales Limit) إن كان مفعّلاً من لوحة التحكم
    const dailyLimit = Math.max(0, Number(prod.dailySalesLimit || 0));
    if (dailyLimit > 0) {
      const todayISO = new Date().toISOString().slice(0, 10);
      const soldToday = (prod.dailySoldDate === todayISO) ? Math.max(0, Number(prod.dailySoldCount || 0)) : 0;
      const dailyRemaining = Math.max(0, dailyLimit - soldToday);
      avail = Math.min(avail, dailyRemaining);
    }
    return avail;
  }

  function toggleSizeGuide() {
    document.getElementById('pd-size-guide').classList.toggle('hidden');
  }

  function getOfferTiers(prod, customUnitPrice) {
    const base = [{ qty: 1, title: 'قطعة واحدة', badge: '', discPct: 0, bundlePrice: null, freeShip: false }];
    if (!prod || prod.enableOffers === false) return base;
    const unitPrice = Math.max(0, Number(customUnitPrice !== undefined ? customUnitPrice : prod.price) || 0);
    // ربط كامل 100% بعروض الكميات + محرك BOGO المحددين في لوحة التحكم (admin.html)
    const customOffers = Array.isArray(prod.quantityOffers) ? prod.quantityOffers : [];
    const dynamic = customOffers
      .filter(o => o && Number(o.qty) >= 2 && Number(o.bundlePrice) > 0)
      .sort((a, b) => Number(a.qty) - Number(b.qty))
      .map(o => {
        const q = Number(o.qty);
        const bp = Number(o.bundlePrice);
        const rawTotal = unitPrice * q;
        const discPct = rawTotal > 0 ? Math.max(0, Math.round(((rawTotal - bp) / rawTotal) * 100)) : 0;
        const label = q === 2 ? 'قطعتين' : `${q} قطع`;
        return {
          qty: q,
          title: discPct > 0 ? `${label} (وفر ${discPct}%)` : label,
          badge: String(o.badge || '').trim(),
          discPct,
          bundlePrice: bp,
          freeShip: Boolean(o.freeShip)
        };
      });

    if (prod.bogoOffer && prod.bogoOffer.active && unitPrice > 0) {
      const bType = prod.bogoOffer.type || 'free_second';
      const bQty = bType === 'free_gift_3' ? 3 : 2;
      if (!dynamic.some(d => d.qty === bQty)) {
        let bp = unitPrice;
        let defaultTitle = 'قطعتين (1+1 مجاناً)';
        if (bType === 'percent_second') {
          const pct = Math.min(100, Math.max(1, Number(prod.bogoOffer.value || 50)));
          bp = Math.round(unitPrice + unitPrice * (1 - pct / 100));
          defaultTitle = `قطعتين (خصم ${pct}% على الثانية)`;
        } else if (bType === 'free_gift_3') {
          bp = unitPrice * 2;
          defaultTitle = '3 قطع (2+1 مجاناً)';
        }
        const rawTotal = unitPrice * bQty;
        const discPct = rawTotal > 0 ? Math.max(0, Math.round(((rawTotal - bp) / rawTotal) * 100)) : 0;
        dynamic.push({
          qty: bQty,
          title: defaultTitle,
          badge: String(prod.bogoOffer.badge || '').trim(),
          discPct,
          bundlePrice: bp,
          freeShip: false
        });
        dynamic.sort((a, b) => a.qty - b.qty);
      }
    }
    return [...base, ...dynamic];
  }

  function renderPdOfferTiers() {
    const prod = state.currentProduct;
    if (!prod) return;
    const avail = getAvailableStockForSelection(prod, state.pdSelectedColor, state.pdSelectedSize);
    if (state.pdSelectedTier > avail && avail > 0) {
      state.pdSelectedTier = 1;
    }
    const unitPrice = getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize);
    const tiers = getOfferTiers(prod, unitPrice);
    if (!tiers.some(t => t.qty === state.pdSelectedTier)) {
      state.pdSelectedTier = 1;
    }
    const wrap = document.getElementById('pd-offer-tiers');

    wrap.innerHTML = tiers.map(t => {
      const rawTotal = unitPrice * t.qty;
      const net = (t.bundlePrice != null && t.bundlePrice > 0) ? t.bundlePrice : (rawTotal - Math.round(rawTotal * (t.discPct / 100)));
      const disc = Math.max(0, rawTotal - net);
      const disabled = t.qty > avail;
      const active = !disabled && state.pdSelectedTier === t.qty;

      return `
        <div onclick="${disabled ? `showToast('⚠️ المتاح بالمخزون (${avail}) قطعة فقط', 'error')` : `selectPdTier(${t.qty})`}" class="tier-card ${disabled ? 'opacity-50 bg-slate-100 border-slate-200 cursor-not-allowed' : (active ? 'active' : 'border-slate-200 bg-white hover:border-slate-300 cursor-pointer')} border-2 rounded-2xl p-3 transition flex items-center justify-between gap-2">
          <div class="flex items-center gap-2.5">
            <div class="w-5 h-5 rounded-full border-2 flex items-center justify-center ${active ? 'border-brand' : 'border-slate-300'}">
              ${active ? '<div class="w-2.5 h-2.5 rounded-full bg-brand"></div>' : ''}
            </div>
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-xs sm:text-sm font-extrabold text-slate-900">${escapeHTML(t.title)}</span>
                ${t.badge ? `<span class="px-2 py-0.5 rounded-md bg-brand text-white text-[10px] font-black">${escapeHTML(t.badge)}</span>` : ''}
              </div>
              ${t.freeShip ? '<div class="text-[11px] font-bold text-emerald-600 mt-0.5"><i class="fa-solid fa-truck-fast ml-1"></i>شحن مجاني</div>' : ''}
            </div>
          </div>
          <div class="text-left shrink-0">
            <div class="text-sm sm:text-base font-black text-slate-900">${formatEGP(net)}</div>
            ${disc > 0 ? `<div class="text-[11px] text-slate-400 line-through font-bold">${formatEGP(rawTotal)}</div>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  function selectPdTier(qty) {
    state.pdSelectedTier = qty;
    renderPdOfferTiers();
    recalcQuickOrderSummary();
  }

  // قائمة الشحن للزبون: فقط المناطق/المحافظات والأحياء اللي صاحب المحل ضافها
  // في لوحة التحكم، بأسمائها وأسعارها كما هي (مثال: القليوبية - بنها).
  function populateGovSelect(selectId) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const currentVal = sel.value;
    // مفيش محافظة مختارة تلقائياً: الزبون يختار بنفسه عشان الشحن ما يتحسبش غلط
    sel.innerHTML = '<option value="">اختر المحافظة / المنطقة</option>' + state.shippingRates.map(r =>
      `<option value="${escapeHTML(r.id)}">${escapeHTML(r.name)} (${r.fee} ج.م)</option>`
    ).join('');
    sel.value = state.shippingRates.some(r => r.id === currentVal) ? currentVal : '';
  }

  // اختيار الشحن الحالي: منطقة من مناطق اللوحة، أو لسه ما اختارش
  function resolveShippingChoice(govId) {
    const gov = state.shippingRates.find(r => r.id === govId);
    if (gov) return { ...gov, selected: true, shippingTbd: false };
    return { id: '', name: '', fee: 0, selected: false, shippingTbd: false };
  }

  function getEffectivePrice(prod, color = '', size = '') {
    if (!prod) return 0;
    if (prod.flashSale && prod.flashPrice > 0) {
      const exp = prod.flashExpire ? new Date(prod.flashExpire).getTime() : 0;
      if (!exp || exp > Date.now()) return prod.flashPrice;
    }
    if (size && prod.sizePrices && Number(prod.sizePrices[size]) > 0) {
      return Number(prod.sizePrices[size]);
    }
    if (color && prod.colorPrices && Number(prod.colorPrices[color]) > 0) {
      return Number(prod.colorPrices[color]);
    }
    return Number(prod.price || 0);
  }

  function validateCoupon(code, subtotal) {
    const found = state.coupons.find(c => c.code.toUpperCase() === code && c.active);
    if (!found) return { ok: false, msg: 'كود الخصم غير صحيح أو غير مفعّل' };
    if (found.expireAt && new Date(found.expireAt).getTime() < Date.now()) {
      return { ok: false, msg: 'عذراً، انتهت صلاحية كود الخصم' };
    }
    if (Number(found.maxUses || 0) > 0 && Number(found.usedCount || 0) >= Number(found.maxUses)) {
      return { ok: false, msg: 'عذراً، اكتمل العدد المسموح لاستخدام هذا الكوبون!' };
    }
    if (found.minOrder > 0 && subtotal < found.minOrder) {
      return { ok: false, msg: `الحد الأدنى لتطبيق هذا الكوبون هو ${formatEGP(found.minOrder)}` };
    }
    return { ok: true, coupon: found };
  }

  function applyQuickOrderCoupon() {
    const code = document.getElementById('qo-coupon-input').value.trim().toUpperCase();
    const msg = document.getElementById('qo-coupon-msg');
    msg.classList.remove('hidden');

    if (!code) {
      state.pdAppliedCoupon = null;
      msg.className = 'text-xs font-bold mt-1 text-slate-500';
      msg.textContent = 'تم إلغاء الكوبون';
      recalcQuickOrderSummary();
      return;
    }

    const subtotal = getEffectivePrice(state.currentProduct, state.pdSelectedColor, state.pdSelectedSize) * state.pdSelectedTier;
    const res = validateCoupon(code, subtotal);
    if (!res.ok) {
      state.pdAppliedCoupon = null;
      msg.className = 'text-xs font-bold mt-1 text-rose-600';
      msg.textContent = res.msg;
    } else {
      state.pdAppliedCoupon = res.coupon;
      msg.className = 'text-xs font-bold mt-1 text-emerald-600';
      msg.textContent = `تم تطبيق الكوبون (${res.coupon.code}) بخصم ${res.coupon.type === 'percent' ? res.coupon.value + '%' : formatEGP(res.coupon.value)}`;
    }
    recalcQuickOrderSummary();
  }

  function getQuickOrderCalculation() {
    const prod = state.currentProduct;
    const unitPrice = getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize);
    const tiers = getOfferTiers(prod, unitPrice);
    const tier = tiers.find(t => t.qty === state.pdSelectedTier) || tiers[0];

    const subtotal = unitPrice * tier.qty;
    const afterTier = (tier.bundlePrice != null && tier.bundlePrice > 0)
      ? tier.bundlePrice
      : Math.max(0, subtotal - Math.round(subtotal * (tier.discPct / 100)));
    const tierDiscount = Math.max(0, subtotal - afterTier);

    let couponDiscount = 0;
    if (state.pdAppliedCoupon) {
      couponDiscount = state.pdAppliedCoupon.type === 'percent'
        ? Math.round(afterTier * (state.pdAppliedCoupon.value / 100))
        : Math.min(afterTier, state.pdAppliedCoupon.value);
    }

    const totalDiscount = tierDiscount + couponDiscount;
    const afterDiscounts = Math.max(0, subtotal - totalDiscount);
    const govId = document.getElementById('qo-gov').value;
    const gov = resolveShippingChoice(govId);
    const freeThreshold = Number(state.settings.freeShippingThreshold ?? 1500);
    const isFreeShipping = gov.selected && !gov.shippingTbd && (tier.freeShip || (freeThreshold > 0 && afterDiscounts >= freeThreshold));
    const shippingFee = isFreeShipping ? 0 : Number(gov.fee || 0);
    const isPrepaidMandatory = state.settings.prepaidShippingMode === 'mandatory' && shippingFee > 0;
    const prepaidShipping = isPrepaidMandatory ? shippingFee : 0;
    const codDueAmount = isPrepaidMandatory ? afterDiscounts : (afterDiscounts + shippingFee);
    const totalWithShipping = afterDiscounts + shippingFee;
    const total = codDueAmount;

    return { qty: tier.qty, subtotal, tierDiscount, couponDiscount, totalDiscount, shippingFee, prepaidShipping, codDueAmount, totalWithShipping, isPrepaidMandatory, total, govName: gov.name, govSelected: gov.selected, shippingTbd: gov.shippingTbd, isFreeShipping };
  }

  function syncCustomPaymentMethodsUI() {
    const customs = Array.isArray(state.settings.customPaymentMethods) ? state.settings.customPaymentMethods : [];
    if (!customs.length) return;
    ['qo-payment', 'cc-payment'].forEach(selId => {
      const sel = document.getElementById(selId);
      if (!sel) return;
      sel.querySelectorAll('option[data-custom-pm="1"]').forEach(o => o.remove());
      customs.forEach(m => {
        const name = String(m || '').trim();
        if (!name) return;
        const exists = Array.from(sel.options).some(o => o.value === name);
        if (!exists) {
          const opt = document.createElement('option');
          opt.value = name;
          opt.textContent = `💳 ${name}`;
          opt.dataset.customPm = '1';
          sel.appendChild(opt);
        }
      });
    });
  }

  function recalcQuickOrderSummary() {
    if (!state.currentProduct) return;
    const calc = getQuickOrderCalculation();

    document.getElementById('qo-sum-qty').textContent = calc.qty;
    document.getElementById('qo-sum-subtotal').textContent = formatEGP(calc.subtotal);

    const tierRow = document.getElementById('qo-sum-tier-row');
    if (calc.tierDiscount > 0) {
      tierRow.classList.remove('hidden');
      tierRow.classList.add('flex');
      document.getElementById('qo-sum-tier-disc').textContent = `-${formatEGP(calc.tierDiscount)}`;
    } else {
      tierRow.classList.add('hidden');
      tierRow.classList.remove('flex');
    }

    const cRow = document.getElementById('qo-sum-coupon-row');
    if (calc.couponDiscount > 0 && state.pdAppliedCoupon) {
      cRow.classList.remove('hidden');
      cRow.classList.add('flex');
      document.getElementById('qo-sum-coupon-code').textContent = state.pdAppliedCoupon.code;
      document.getElementById('qo-sum-coupon-disc').textContent = `-${formatEGP(calc.couponDiscount)}`;
    } else {
      cRow.classList.add('hidden');
      cRow.classList.remove('flex');
    }

    document.getElementById('qo-sum-shipping').innerHTML = !calc.govSelected
      ? '<span class="text-slate-500 font-black">اختر المحافظة / المنطقة لحساب الشحن</span>'
      : calc.shippingTbd
        ? '<span class="text-amber-700 font-black">يُؤكد عند التواصل</span>'
        : calc.isFreeShipping
          ? '<span class="text-emerald-600 font-black">مجاني 🎉</span>'
          : (calc.isPrepaidMandatory
            ? `<span class="text-amber-700 font-black">${formatEGP(calc.shippingFee)} (يُسدد مقدماً — مخصوم من الاستلام)</span>`
            : formatEGP(calc.shippingFee));

    document.getElementById('qo-sum-total').textContent = calc.isPrepaidMandatory
      ? `${formatEGP(calc.codDueAmount)} (المطلوب عند الاستلام)`
      : formatEGP(calc.total);
    document.getElementById('pd-sticky-total').textContent = formatEGP(calc.total);
    renderPaymentHint('qo-payment', 'qo-payment-hint');
  }

  function scrollToQuickForm() {
    document.getElementById('pd-cod-form-container').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function generateTrackingCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = new Uint8Array(8);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
    const part = Array.from(bytes, b => chars[b % chars.length]).join('');
    return `TRK-${part.slice(0, 4)}-${part.slice(4)}`;
  }
  function normalizePhoneDigits(v) {
    return String(v || '').replace(/\D/g, '').replace(/^20(?=1)/, '');
  }
  async function trackingPhoneHash(code, phone) {
    const raw = `${String(code || '').toUpperCase()}|${normalizePhoneDigits(phone)}`;
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) { return ''; }
  }
  async function sha256Hex(raw) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(raw || '')));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  }
  function generateCustomerSecret() {
    const bytes = new Uint8Array(24);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  // سجل العميل الأصلي على السيرفر: shops/{shopId}/customers/{customerId}
  // customerId مش رقم التليفون؛ هو بصمة سرية ما تتخمنش، فمفيش حد يفتح
  // طلبات غيره برقم تليفون بس. الرقم نفسه محفوظ جوه السجل للوحة التحكم.
  async function attachCustomerIdentity(orderPayload) {
    loadCustomerProfile();
    const prof = state.customerProfile || {};
    const phoneKey = normalizePhoneDigits(orderPayload.phone1);
    let customerId = '';
    let customerSecret = '';
    if (prof.customerId && normalizePhoneDigits(prof.phone1) === phoneKey) {
      customerId = prof.customerId;
      customerSecret = prof.customerSecret || '';
    } else {
      customerSecret = generateCustomerSecret();
      customerId = await sha256Hex(`${state.shopId}|${phoneKey}|${customerSecret}`);
    }
    orderPayload.customerId = customerId;
    orderPayload.customerPhoneKey = phoneKey;
    saveCustomerProfile({
      ...prof,
      name: orderPayload.customerName || prof.name || '',
      phone1: orderPayload.phone1 || prof.phone1 || '',
      phone2: orderPayload.phone2 || prof.phone2 || '',
      address: orderPayload.address || prof.address || '',
      city: orderPayload.city || prof.city || '',
      paymentMethod: orderPayload.paymentMethod || prof.paymentMethod || '',
      customerId, customerSecret
    });
    return customerId;
  }
  async function upsertCustomerOnServer(db, orderPayload) {
    if (!db || !orderPayload.customerId) return;
    const ref = db.collection('customers').doc(orderPayload.customerId);
    const nowIso = new Date().toISOString();
    const orderRef = {
      orderId: String(orderPayload.id || ''),
      orderNumber: orderPayload.orderNumber || orderPayload.id || '',
      trackingCode: orderPayload.trackingCode || '',
      date: orderPayload.date || orderPayload.createdAt || nowIso,
      grandTotal: Number(orderPayload.grandTotal ?? orderPayload.total ?? 0) || 0,
      status: orderPayload.status || 'new'
    };
    const apply = (existing) => {
      const old = existing || {};
      const refs = Array.isArray(old.orderRefs) ? old.orderRefs : [];
      const already = refs.some(r => String(r.orderId) === orderRef.orderId || (orderRef.trackingCode && r.trackingCode === orderRef.trackingCode));
      const nextRefs = already
        ? refs.map(r => (String(r.orderId) === orderRef.orderId ? { ...r, ...orderRef } : r))
        : [orderRef, ...refs].slice(0, 200);
      return {
        shop_id: state.shopId,
        customerId: orderPayload.customerId,
        name: orderPayload.customerName || old.name || '',
        phone1: orderPayload.phone1 || old.phone1 || '',
        phoneKey: normalizePhoneDigits(orderPayload.phone1 || old.phone1),
        phone2: orderPayload.phone2 || old.phone2 || '',
        address: orderPayload.address || old.address || '',
        city: orderPayload.city || old.city || '',
        paymentMethod: orderPayload.paymentMethod || old.paymentMethod || '',
        firstOrderAt: old.firstOrderAt || orderRef.date,
        lastOrderAt: orderRef.date,
        lastOrderId: orderRef.orderId,
        lastTrackingCode: orderRef.trackingCode,
        ordersCount: already ? Math.max(Number(old.ordersCount) || 0, nextRefs.length) : (Number(old.ordersCount) || 0) + 1,
        totalSpend: already ? (Number(old.totalSpend) || 0) : (Number(old.totalSpend) || 0) + orderRef.grandTotal,
        orderRefs: nextRefs,
        updatedAt: nowIso
      };
    };
    const rawFs = (window.firebase && typeof window.firebase.firestore === 'function') ? window.firebase.firestore() : null;
    if (rawFs && typeof rawFs.runTransaction === 'function') {
      await rawFs.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        tx.set(ref, apply(snap.exists ? (snap.data() || {}) : null), { merge: true });
      });
    } else {
      const snap = await ref.get();
      await ref.set(apply(snap.exists ? (snap.data() || {}) : null), { merge: true });
    }
  }
  // استرجاع «طلباتي» من السيرفر بعد مسح البيانات/تغيير الجهاز:
  // لازم كود تتبع سري واحد + رقم الموبايل، ومنه نوصل لسجل العميل وكل طلباته.
  async function restoreCustomerFromServer(db, customerId, phone) {
    if (!db || !/^[a-f0-9]{64}$/.test(String(customerId || ''))) return null;
    const snap = await db.collection('customers').doc(customerId).get();
    if (!snap.exists) return null;
    const cust = snap.data() || {};
    if (normalizePhoneDigits(cust.phone1 || cust.phoneKey) !== normalizePhoneDigits(phone)) return null;
    const prev = state.customerProfile || {};
    saveCustomerProfile({
      ...prev,
      name: cust.name || prev.name || '', phone1: cust.phone1 || phone || '',
      phone2: cust.phone2 || prev.phone2 || '', address: cust.address || prev.address || '',
      city: cust.city || prev.city || '', paymentMethod: cust.paymentMethod || prev.paymentMethod || '',
      customerId, customerSecret: prev.customerSecret || ''
    });
    const refs = Array.isArray(cust.orderRefs) ? cust.orderRefs : [];
    const restored = [];
    for (const ref of refs.slice(0, 50)) {
      if (!ref.trackingCode) continue;
      try {
        const tDoc = await db.collection('order_tracking').doc(ref.trackingCode).get();
        if (!tDoc.exists) continue;
        const data = tDoc.data() || {};
        const hash = await trackingPhoneHash(ref.trackingCode, phone);
        if (!hash || data.phoneHash !== hash) continue;
        const order = { ...data, id: data.orderId || ref.orderId, trackingCode: ref.trackingCode, customerId };
        rememberMyOrder(order, phone);
        restored.push(order);
      } catch (_) { }
    }
    return { customer: cust, orders: restored };
  }

  async function saveTrackingDoc(db, orderPayload) {
    if (!db || !orderPayload.trackingCode) return;
    const doc = {
      orderId: String(orderPayload.id), orderNumber: orderPayload.orderNumber || orderPayload.id,
      trackingCode: orderPayload.trackingCode,
      customerId: orderPayload.customerId || '',
      phoneHash: await trackingPhoneHash(orderPayload.trackingCode, orderPayload.phone1),
      customerName: orderPayload.customerName || '', city: orderPayload.city || '',
      status: orderPayload.status || 'new', cancelRequestStatus: orderPayload.cancelRequestStatus || '',
      date: orderPayload.date || orderPayload.createdAt || '', createdAt: orderPayload.createdAt || '',
      discountAmount: orderPayload.discountAmount || 0,
      deliveryFee: orderPayload.deliveryFee ?? orderPayload.shippingFee ?? 0,
      grandTotal: orderPayload.grandTotal ?? orderPayload.total ?? 0,
      subtotal: orderPayload.subtotal || 0, isPrepaidShipping: Boolean(orderPayload.isPrepaidShipping),
      prepaidShipping: orderPayload.prepaidShipping || 0, codDueAmount: orderPayload.codDueAmount || 0,
      items: (orderPayload.items || []).map(i => ({ name: i.name || '', size: i.size || '', color: i.color || '', qty: Number(i.qty) || 1, price: Number(i.price || i.unitPrice) || 0 })),
      updatedAt: new Date().toISOString()
    };
    await db.collection('order_tracking').doc(orderPayload.trackingCode).set(doc, { merge: true });
  }

  async function saveOrderToFirestore(orderPayload) {
    // 🛡️ حماية ضد السبام وإغراق المتجر بطلبات متكررة (Rate Limiting: طلب كل 15 ثانية كحد أقصى)
    try {
      const lastOrderTs = Number(sessionStorage.getItem('bayan_last_order_ts') || 0);
      const elapsedSec = Math.floor((Date.now() - lastOrderTs) / 1000);
      if (lastOrderTs > 0 && elapsedSec < 15) {
        throw new Error(`⚠️ يرجى الانتظار ${15 - elapsedSec} ثانية قبل إرسال طلب جديد للحماية من التكرار.`);
      }
    } catch (rateErr) {
      if (rateErr && rateErr.message && rateErr.message.includes('⚠️')) throw rateErr;
    }

    // 🛡️ تنظيف وتحقق صارم من نصوص الطلب والكميات لمنع الحقن والتلاعب
    const stripTags = (s, maxLen = 180) => String(s || '').replace(/[<>]/g, '').trim().slice(0, maxLen);
    if (orderPayload) {
      orderPayload.customerName = stripTags(orderPayload.customerName, 80);
      orderPayload.address = stripTags(orderPayload.address, 220);
      if (orderPayload.notes) orderPayload.notes = stripTags(orderPayload.notes, 250);
      if (orderPayload.city) orderPayload.city = stripTags(orderPayload.city, 60);
      if (Array.isArray(orderPayload.items)) {
        for (const it of orderPayload.items) {
          const q = Number(it.qty || 0);
          if (!Number.isFinite(q) || q < 1 || q > 50) {
            throw new Error('⚠️ كمية غير صالحة في الطلب (الحد الأقصى 50 قطعة للصنف).');
          }
          if (Number(it.unitPrice) < 0 || Number(it.total) < 0) {
            throw new Error('⚠️ بيانات السعر غير صالحة.');
          }
        }
      }
    }

    const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
    if (!db) throw new Error('تعذر الاتصال بقاعدة البيانات السحابية');
    await attachCustomerIdentity(orderPayload);

    const rawFs = (window.firebase && typeof window.firebase.firestore === 'function') ? window.firebase.firestore() : null;
    const todayISO = new Date().toISOString().slice(0, 10);
    const items = Array.isArray(orderPayload.items) ? orderPayload.items : [];
    const appliedUpdates = [];

    if (rawFs && typeof rawFs.runTransaction === 'function') {
      // 🔒 معاملة ذرّية (Atomic Firestore Transaction) مع تجميع عناصر نفس المنتج لمنع إلغاء خصم المقاسات المتعددة
      await rawFs.runTransaction(async (tx) => {
        const grouped = new Map();
        for (const it of items) {
          if (!it.productId) continue;
          if (!grouped.has(it.productId)) grouped.set(it.productId, []);
          grouped.get(it.productId).push(it);
        }

        const reads = [];
        for (const [productId, prodItems] of grouped.entries()) {
          const prodRef = db.collection('products').doc(productId);
          const snap = await tx.get(prodRef);
          reads.push({ productId, prodItems, prodRef, snap });
        }

        // التحقق الصارم من الرصيد الحقيقي على السيرفر لحظة الطلب
        for (const { productId, prodItems, prodRef, snap } of reads) {
          if (!snap.exists) {
            throw new Error('⚠️ عذراً، منتج في طلبك لم يعد متاحاً — حدّث الصفحة وحاول تاني');
          }
          const d = snap.data() || {};
          if (d.active === false || d.isFrozen === true || d.isDeleted === true) {
            throw new Error(`⚠️ عذراً، «${d.name || 'منتج في طلبك'}» لم يعد متاحاً للطلب`);
          }
          let liveStock = Math.max(0, Number(d.stock ?? d.stockQty ?? 0));
          const hasVariants = d.variantsStock && typeof d.variantsStock === 'object' && Object.keys(d.variantsStock).length > 0;
          const vCopy = hasVariants ? { ...d.variantsStock } : null;

          const dailyLimit = Math.max(0, Number(d.dailySalesLimit || 0));
          const prevDailySold = (d.dailySoldDate === todayISO) ? Math.max(0, Number(d.dailySoldCount || 0)) : 0;
          let totalReqForProd = 0;

          for (const it of prodItems) {
            const reqQty = Math.max(1, Number(it.qty) || 1);
            totalReqForProd += reqQty;
            const normSize = (it.size && it.size !== '-') ? String(it.size).trim() : 'موحد';
            const normColor = (it.color && it.color !== '-') ? String(it.color).trim() : 'قياسي';
            const exactKey = `${normSize}|${normColor}`;

            let effAvail = liveStock;
            if (hasVariants) {
              effAvail = vCopy[exactKey] !== undefined ? Math.max(0, Number(vCopy[exactKey]) || 0) : 0;
            }
            if (dailyLimit > 0) {
              effAvail = Math.min(effAvail, Math.max(0, dailyLimit - (prevDailySold + totalReqForProd - reqQty)));
            }

            if (d.inStock === false || effAvail < reqQty) {
              throw new Error(`⚠️ عذراً، الكمية المطلوبة غير متوفرة من «${it.name || d.name || 'المنتج'}» (${normSize}/${normColor}) — المتاح الآن: ${effAvail} قطعة فقط`);
            }

            if (hasVariants && vCopy[exactKey] !== undefined) {
              vCopy[exactKey] = Math.max(0, (Number(vCopy[exactKey]) || 0) - reqQty);
            }
            liveStock = Math.max(0, liveStock - reqQty);
          }

          const finalStock = hasVariants
            ? Object.values(vCopy).reduce((s, val) => s + Math.max(0, Number(val) || 0), 0)
            : liveStock;

          const updateObj = {
            stock: finalStock,
            stockQty: finalStock,
            inStock: finalStock > 0,
            dailySoldDate: todayISO,
            dailySoldCount: prevDailySold + totalReqForProd,
            updatedAt: new Date().toISOString()
          };
          if (hasVariants) {
            updateObj.variantsStock = vCopy;
          }

          tx.set(prodRef, updateObj, { merge: true });
          appliedUpdates.push({ productId, updateObj });
        }

        const orderRef = db.collection('orders').doc(orderPayload.id);
        tx.set(orderRef, orderPayload);
      });
    } else {
      await db.collection('orders').doc(orderPayload.id).set(orderPayload);
    }

    // تسجيل توقيت نجاح الطلب للحماية من التكرار والسبام
    try { sessionStorage.setItem('bayan_last_order_ts', String(Date.now())); } catch (_) { }

    // 🎟️ زيادة عدّاد استخدام الكوبون تلقائياً في Firestore إذا استخدم العميل كوبون خصم
    if (orderPayload && orderPayload.couponCode) {
      try {
        const cCode = String(orderPayload.couponCode).trim().toUpperCase();
        const incVal = (window.firebase && firebase.firestore && firebase.firestore.FieldValue)
          ? firebase.firestore.FieldValue.increment(1)
          : null;
        if (cCode && incVal) {
          db.collection('coupons').doc(cCode).set({ usedCount: incVal, updatedAt: new Date().toISOString() }, { merge: true }).catch(() => { });
        }
      } catch (_) { }
    }

    // تحديث الرصيد في الذاكرة والكاش المحلي فوراً بعد نجاح المعاملة
    for (const { productId, updateObj } of appliedUpdates) {
      const p = state.products.find(x => x.id === productId);
      if (!p) continue;
      p.stock = updateObj.stock;
      p.stockQty = updateObj.stockQty;
      p.inStock = updateObj.inStock;
      p.dailySoldDate = updateObj.dailySoldDate;
      p.dailySoldCount = updateObj.dailySoldCount;
      if (updateObj.variantsStock) p.variantsStock = updateObj.variantsStock;
    }
    try {
      localStorage.setItem(`bayan_store_prods_v2_${state.shopId}`, JSON.stringify({ ts: Date.now(), items: state.products }));
    } catch (_) { }
    if (appliedUpdates.length > 0) {
      renderStorefront();
    }
    try {
      if (typeof BayanIDB !== 'undefined' && typeof BayanIDB.setOrder === 'function') {
        await BayanIDB.setOrder(orderPayload);
      }
    } catch (_) { }
    try { await saveTrackingDoc(db, orderPayload); } catch (e) {
      console.warn('tracking doc, retrying once', e);
      try { await new Promise(r => setTimeout(r, 1200)); await saveTrackingDoc(db, orderPayload); }
      catch (e2) { console.warn('tracking doc retry failed; admin backfill will create it', e2); }
    }
    // سجل العميل وطلباته على السيرفر هو الأصل؛ الجهاز نسخة سريعة بس.
    try { await upsertCustomerOnServer(db, orderPayload); } catch (e) {
      console.warn('customer server record, retrying once', e);
      try { await new Promise(r => setTimeout(r, 1200)); await upsertCustomerOnServer(db, orderPayload); }
      catch (e2) { console.warn('customer server record failed; admin backfill from orders will rebuild it', e2); }
    }
    rememberMyOrder(orderPayload);
    // إشعار تليجرام فوري للتاجر إن كان مفعّلاً في الإعدادات
    if (state.settings.tgBotToken && state.settings.tgChatId) {
      const text = `🛒 طلب أونلاين جديد (${orderPayload.id})\n👤 العميل: ${orderPayload.customerName}\n📞 الهاتف: ${orderPayload.phone1}\n📍 المنطقة: ${orderPayload.city}\n💰 الإجمالي: ${orderPayload.grandTotal} ج.م`;
      fetch(`https://api.telegram.org/bot${encodeURIComponent(state.settings.tgBotToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: state.settings.tgChatId, text })
      }).catch(() => { });
    }
  }

  async function submitQuickOrder(e) {
    e.preventDefault();
    if (state.submittingOrder) return;
    const prod = state.currentProduct;
    if (!prod) return;
    if (!isProductAvailable(prod)) {
      showToast('عذراً، هذا المنتج غير متوفر حالياً بالمخزون', 'error');
      return;
    }
    const availForSel = getAvailableStockForSelection(prod, state.pdSelectedColor, state.pdSelectedSize);
    const reqTierQty = Math.max(1, Number(state.pdSelectedTier) || 1);
    if (availForSel <= 0 || reqTierQty > availForSel) {
      showToast(`⚠️ عذراً، المتاح حالياً من هذا المقاس/اللون (${availForSel}) قطعة فقط`, 'error');
      return;
    }

    const name = document.getElementById('qo-name').value.trim();
    const phone1 = document.getElementById('qo-phone').value.trim();
    const phone2 = document.getElementById('qo-alt-phone').value.trim();
    const address = document.getElementById('qo-address').value.trim();
    const paymentMethod = document.getElementById('qo-payment').value;

    if (!isValidEgyptPhone(phone1)) {
      showToast('يرجى إدخال رقم موبايل مصري صحيح (11 رقم يبدأ بـ 01)', 'error');
      document.getElementById('qo-phone').focus();
      return;
    }

    const calc = getQuickOrderCalculation();
    if (!calc.govSelected) {
      showToast('اختر المحافظة / المنطقة الأول عشان نحسب الشحن صح', 'error');
      document.getElementById('qo-gov').focus();
      return;
    }
    const minOrderAmt = Math.max(0, Number(state.settings.minOrderAmount || 0));
    if (minOrderAmt > 0 && (calc.subtotal - calc.totalDiscount) < minOrderAmt) {
      showToast(`⚠️ عذراً، الحد الأدنى لإتمام الطلب في المتجر هو ${formatEGP(minOrderAmt)} (يمكنك إضافة منتجات أخرى للسلة لإكمال المبلغ)`, 'error');
      return;
    }
    const orderId = await generateNextOrderId();
    const nowIso = new Date().toISOString();

    const order = {
      shop_id: state.shopId,
      id: orderId,
      orderNumber: Number(orderId) || 1,
      trackingCode: generateTrackingCode(),
      cancelRequestStatus: '',
      customerName: name,
      phone1,
      phone2,
      city: calc.govName,
      address,
      notes: '',
      date: nowIso,
      createdAt: nowIso,
      status: 'new',
      deliveryFee: calc.shippingFee,
      shippingFee: calc.shippingFee,
      discountAmount: calc.totalDiscount,
      tierDiscount: calc.tierDiscount || 0,
      couponDiscount: calc.couponDiscount || 0,
      couponCode: state.pdAppliedCoupon ? state.pdAppliedCoupon.code : '',
      couponType: state.pdAppliedCoupon ? (state.pdAppliedCoupon.type || 'fixed') : '',
      couponValue: state.pdAppliedCoupon ? Number(state.pdAppliedCoupon.value || 0) : 0,
      subtotal: calc.subtotal,
      totalWithShipping: calc.totalWithShipping,
      isPrepaidShipping: calc.isPrepaidMandatory,
      shippingTbd: Boolean(calc.shippingTbd),
      prepaidShipping: calc.prepaidShipping,
      codDueAmount: calc.codDueAmount,
      grandTotal: calc.total,
      paymentMethod,
      items: [{
        productId: prod.id,
        pos_id: prod.pos_id || '',
        code: prod.code || '',
        barcode: prod.barcode || '',
        name: prod.name,
        image: resolveColorImage(prod, state.pdSelectedColor) || (prod.images && prod.images[0]) || '',
        size: state.pdSelectedSize || '',
        color: state.pdSelectedColor || '',
        qty: calc.qty,
        price: getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize),
        unitPrice: getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize),
        total: getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize) * calc.qty
      }]
    };

    const btn = document.getElementById('qo-submit-btn');
    state.submittingOrder = true;
    if (btn) btn.disabled = true;

    try {
      saveCustomerProfile({ name, phone1, phone2, address, govId: document.getElementById('qo-gov').value, city: calc.govName, paymentMethod });
      await saveOrderToFirestore(order);
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.markOrderCompleted === 'function') {
        await window.BayanAbandonedCartTracker.markOrderCompleted(order);
      }
      closeProductDetail();
      document.getElementById('pd-quick-order-form').reset();
      showOrderSuccessModal(order);
    } catch (err) {
      console.error('Order submit error:', err);
      showToast((err && err.message && err.message.includes('⚠️')) ? err.message : 'حدث خطأ أثناء إرسال الطلب، يرجى المحاولة مرة أخرى', 'error');
    } finally {
      state.submittingOrder = false;
      if (btn) btn.disabled = false;
    }
  }

  function orderViaWhatsApp() {
    const prod = state.currentProduct;
    const waNum = formatWhatsAppNumber(state.settings.whatsappNumber || '');
    if (!prod || !waNum) return;
    const calc = getQuickOrderCalculation();
    const minOrderAmt = Math.max(0, Number(state.settings.minOrderAmount || 0));
    if (minOrderAmt > 0 && (calc.subtotal - calc.totalDiscount) < minOrderAmt) {
      showToast(`⚠️ عذراً، الحد الأدنى لإتمام الطلب في المتجر هو ${formatEGP(minOrderAmt)} (يمكنك إضافة منتجات أخرى للسلة لإكمال المبلغ)`, 'error');
      return;
    }
    const name = document.getElementById('qo-name').value.trim() || 'عميل جديد';
    const phone = document.getElementById('qo-phone').value.trim() || '-';
    const address = document.getElementById('qo-address').value.trim() || '-';
    const payment = document.getElementById('qo-payment').value;

    const msg = [
      `أهلاً ${state.settings.storeName} 👋`,
      `أرغب في طلب المنتج التالي:`,
      `• المنتج: ${prod.name}`,
      state.pdSelectedColor ? `• اللون: ${state.pdSelectedColor}` : null,
      state.pdSelectedSize ? `• المقاس: ${state.pdSelectedSize}` : null,
      `• الكمية: ${calc.qty}`,
      `• الإجمالي شامل الشحن: ${formatEGP(calc.total)}`,
      `• طريقة الدفع: ${payment}`,
      `--- بيانات العميل ---`,
      `الاسم: ${name}`,
      `الموبايل: ${phone}`,
      `المحافظة: ${calc.govName}`,
      `العنوان: ${address}`
    ].filter(Boolean).join('\n');

    window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`, '_blank');
  }

  /* =========================================================================
   * 7. PRODUCT TABS & REVIEWS (SAVED TO FIRESTORE)
   * ========================================================================= */
  function switchPdTab(tab) {
    state.pdActiveTab = tab;
    document.querySelectorAll('.pd-tab-btn').forEach(btn => {
      const isActive = btn.dataset.pdtab === tab;
      btn.className = `pd-tab-btn px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm shrink-0 transition ${isActive ? 'font-extrabold bg-slate-900 text-white' : 'font-bold text-slate-600 hover:bg-slate-100'
        }`;
    });
    renderPdTabContent();
  }

  function renderPdTabContent() {
    const prod = state.currentProduct;
    if (!prod) return;
    const revs = getApprovedReviews(prod);
    document.querySelectorAll('.pd-reviews-count').forEach(el => (el.textContent = revs.length));

    let html = '';
    if (state.pdActiveTab === 'desc') {
      html = `
        <div class="space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
          <p>${escapeHTML(prod.description || 'منتج عالي الجودة بخامات مختارة بعناية وتقفيل دقيق.')}</p>
          <ul class="space-y-1.5 pt-2 border-t border-slate-100 text-slate-600">
            <li><i class="fa-solid fa-circle-check text-emerald-500 ml-1.5"></i>خامات مختارة بعناية ومطابقة للصور 100%</li>
            <li><i class="fa-solid fa-circle-check text-emerald-500 ml-1.5"></i>إمكانية فتح الشحنة ومعاينة المنتج قبل الدفع</li>
            <li><i class="fa-solid fa-circle-check text-emerald-500 ml-1.5"></i>ضمان استبدال مجاني في حالة وجود أي عيب صناعة</li>
          </ul>
        </div>`;
    } else if (state.pdActiveTab === 'shipping') {
      const estTime = state.settings.estimatedTime || 'القاهرة والجيزة خلال 24 - 48 ساعة عمل، وباقي المحافظات خلال 2 - 4 أيام عمل.';
      const retPolicy = state.settings.returnPolicyText || 'يمكنك استبدال المقاس أو إرجاع المنتج خلال 14 يوم من تاريخ الاستلام بشرط وجود المنتج بحالته الأصلية.';
      const prepaidNote = state.settings.prepaidShippingMode === 'mandatory'
        ? `<div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900"><strong class="block mb-1">💳 سياسة دفع الشحن مقدماً:</strong>يتم تحويل مصاريف الشحن مقدماً لتأكيد الجدية، ويُخصم مبلغ الشحن من الإجمالي المطلوب عند الاستلام (تدفع للمندوب قيمة المنتجات فقط).</div>`
        : '';
      html = `
        <div class="space-y-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed">
          <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
            <strong class="text-slate-900 block mb-1"><i class="fa-solid fa-truck text-brand ml-1.5"></i>مدة التوصيل:</strong>
            ${escapeHTML(estTime)}
          </div>
          <div class="p-3 rounded-2xl bg-slate-50 border border-slate-200">
            <strong class="text-slate-900 block mb-1"><i class="fa-solid fa-rotate-left text-emerald-600 ml-1.5"></i>سياسة الاستبدال والاسترجاع:</strong>
            ${escapeHTML(retPolicy)}
          </div>
          ${prepaidNote}
        </div>`;
    } else {
      html = `
        <div class="space-y-4">
          <div class="space-y-2.5 max-h-60 overflow-y-auto pl-1">
            ${revs.length ? revs.map(r => `
              <div class="p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <div class="flex items-center justify-between mb-1">
                  <span class="text-xs font-extrabold text-slate-900">${escapeHTML(r.name)}</span>
                  <span class="text-amber-400 text-xs">${'★'.repeat(Number(r.rating || 5))}${'☆'.repeat(5 - Number(r.rating || 5))}</span>
                </div>
                <p class="text-xs text-slate-600">${escapeHTML(r.comment)}</p>
                <div class="text-[10px] text-slate-400 mt-1">${escapeHTML(r.date || '')}</div>
              </div>`).join('') : '<p class="text-xs text-slate-400 text-center py-4">لا توجد تقييمات بعد، كن أول من يقيّم هذا المنتج!</p>'}
          </div>

          <form onsubmit="submitProductReview(event)" class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div class="text-xs font-extrabold text-slate-800">أضف تقييمك للمنتج</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input type="text" name="revName" required placeholder="اسمك" class="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none" />
              <select name="revRating" class="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold outline-none">
                <option value="5">★★★★★ ممتاز (5/5)</option>
                <option value="4">★★★★☆ جيد جداً (4/5)</option>
                <option value="3">★★★☆☆ جيد (3/5)</option>
                <option value="2">★★☆☆☆ مقبول (2/5)</option>
                <option value="1">★☆☆☆☆ ضعيف (1/5)</option>
              </select>
            </div>
            <textarea name="revComment" required rows="2" placeholder="اكتب تجربتك مع المنتج..." class="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs outline-none"></textarea>
            <button type="submit" class="btn-brand px-4 py-2 rounded-xl text-xs font-extrabold">إرسال التقييم</button>
            <div class="text-[11px] text-slate-500 font-semibold">تقييمك هيظهر في صفحة المنتج بعد مراجعة المحل واعتماده.</div>
          </form>
        </div>`;
    }

    document.getElementById('pd-tab-content-desktop').innerHTML = html;
    document.getElementById('pd-tab-content-mobile').innerHTML = html;
  }

  async function submitProductReview(e) {
    e.preventDefault();
    const form = e.target;
    const prod = state.currentProduct;
    if (!prod) return;

    const review = {
      id: 'rev-' + Date.now(),
      name: form.revName.value.trim(),
      rating: Number(form.revRating.value),
      comment: form.revComment.value.trim(),
      date: new Date().toISOString().slice(0, 10),
      status: 'pending'
    };

    const updatedReviews = [review, ...(prod.reviews || [])];
    prod.reviews = updatedReviews;

    try {
      const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
      if (db) {
        await db.collection('products').doc(prod.id).set({ reviews: updatedReviews }, { merge: true });
      }
      form.reset();
      renderPdTabContent();
      showToast('شكراً لك! وصل تقييمك وهيظهر بعد مراجعة المحل واعتماده');
    } catch (_) {
      showToast('تعذر حفظ التقييم حالياً', 'error');
    }
  }

  function getProductShareUrl(prod) {
    const url = new URL(window.location.href);
    url.searchParams.set('prod', prod.id);
    return url.toString();
  }

  async function getProductShareFile(prod) {
    try {
      const src = (state.currentProduct && String(state.currentProduct.id) === String(prod.id) && resolveColorImage(prod, state.pdSelectedColor))
        || (Array.isArray(prod.images) && prod.images[0]) || '';
      if (!src) return null;
      const res = await fetch(src);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || !blob.size || !/^image\//.test(blob.type || '')) return null;
      const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').split('+')[0];
      return new File([blob], `${String(prod.name || 'product').replace(/[^\w\u0600-\u06FF-]+/g, '-')}.${ext}`, { type: blob.type });
    } catch (_) { return null; }
  }

  async function shareProduct(productId, channel) {
    const prod = state.products.find(p => String(p.id) === String(productId)) || state.currentProduct;
    if (!prod) return;
    const link = getProductShareUrl(prod);
    const text = `${prod.name} - ${formatEGP(prod.price)}`;
    // المشاركة الأصلية بالصورة: العميل يختار واتساب أو فيسبوك والصورة تروح مع الاسم والسعر واللينك
    if (navigator.share) {
      const file = await getProductShareFile(prod);
      const withFile = file ? { title: prod.name, text: text + '\n' + link, files: [file] } : null;
      if (withFile && (!navigator.canShare || navigator.canShare(withFile))) {
        try { await navigator.share(withFile); return; } catch (e) { if (e && e.name === 'AbortError') return; }
      }
      if (channel !== 'whatsapp' && channel !== 'facebook') {
        try { await navigator.share({ title: prod.name, text, url: link }); return; } catch (_) { return; }
      }
    }
    if (channel === 'whatsapp') {
      const img = (Array.isArray(prod.images) && /^https?:\/\//i.test(prod.images[0] || '')) ? '\n' + prod.images[0] : '';
      window.open(`https://wa.me/?text=${encodeURIComponent(text + img + '\n' + link)}`, '_blank');
    } else if (channel === 'facebook') {
      window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`, '_blank');
    }
  }

  function shareCurrentProduct(channel) {
    if (state.currentProduct) shareProduct(state.currentProduct.id, channel);
  }

  /* =========================================================================
   * 8. CART DRAWER & MULTI-ITEM CHECKOUT
   * ========================================================================= */
  async function quickAddToCart(productId) {
    const prod = state.products.find(p => p.id === productId);
    if (!prod || !isProductAvailable(prod)) {
      showToast('⚠️ عذراً، هذا المنتج غير متوفر حالياً', 'error');
      return;
    }
    // إذا كان للمنتج ألوان أو مقاسات متعددة، نفتح نافذة المنتج ليختار العميل مقاسه ولونه بدقة
    const hasChoices = (Array.isArray(prod.colors) && prod.colors.length > 0) || (Array.isArray(prod.sizes) && prod.sizes.length > 0);
    if (hasChoices) {
      openProductDetail(productId);
      showToast('👆 يرجى اختيار اللون والمقاس المناسب أولاً', 'info');
      return;
    }
    const added = await addItemToCart(prod, '', '', 1);
    if (added) {
      showToast(`تمت إضافة "${prod.name}" إلى السلة`);
    }
  }

  async function addCurrentProductToCart() {
    const prod = state.currentProduct;
    if (!prod) return;
    const effAvail = getAvailableStockForSelection(prod, state.pdSelectedColor, state.pdSelectedSize);
    if (!isProductAvailable(prod) || effAvail <= 0) {
      showToast('⚠️ عذراً، هذا المنتج / المقاس غير متوفر حالياً بالمخزون', 'error');
      return;
    }
    const added = await addItemToCart(prod, state.pdSelectedColor, state.pdSelectedSize, state.pdSelectedTier);
    if (!added) return;
    showToast('تمت الإضافة إلى سلة المشتريات بنجاح');
    openCartDrawer();
  }

  async function addItemToCart(prod, color, size, qty) {
    const avail = getAvailableStockForSelection(prod, color, size);
    if (avail <= 0) {
      showToast('⚠️ عذراً، هذا المقاس/اللون غير متوفر حالياً بالمخزون', 'error');
      return false;
    }
    const key = `${prod.id}__${color}__${size}`;
    const existing = state.cart.find(c => c.key === key);
    if (existing) {
      if (existing.qty + qty > avail) {
        existing.qty = avail;
        showToast(`⚠️ أقصى كمية متاحة بالمخزون من هذا الصنف هي (${avail}) قطعة فقط`, 'error');
      } else {
        existing.qty += qty;
      }
    } else {
      const cappedQty = Math.min(qty, avail);
      if (qty > avail) {
        showToast(`⚠️ أقصى كمية متاحة بالمخزون هي (${avail}) قطعة فقط`, 'error');
      }
      state.cart.push({
        key,
        productId: prod.id,
        pos_id: prod.pos_id || '',
        code: prod.code || '',
        barcode: prod.barcode || '',
        name: prod.name,
        image: resolveColorImage(prod, color) || (prod.images && prod.images[0]) || '',
        color: color || '',
        size: size || '',
        qty: cappedQty,
        unitPrice: getEffectivePrice(prod, color, size)
      });
    }
    await saveCart();
    return true;
  }

  function openCartDrawer() {
    renderCartDrawer();
    document.getElementById('cart-drawer-overlay').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeCartDrawer() {
    try {
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onModalClosed === 'function') {
        window.BayanAbandonedCartTracker.onModalClosed();
      }
    } catch (_) { }
    document.getElementById('cart-drawer-overlay').classList.add('hidden');
    if (document.getElementById('product-detail-modal').classList.contains('hidden')) {
      document.body.style.overflow = '';
    }
  }

  function renderCartDrawer() {
    const listEl = document.getElementById('cart-items-list');
    const footerEl = document.getElementById('cart-drawer-footer');
    const freeBar = document.getElementById('free-shipping-bar');
    const totalQty = state.cart.reduce((s, i) => s + i.qty, 0);
    const subtotal = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    const threshold = Number(state.settings.freeShippingThreshold ?? 1500);

    document.getElementById('drawer-cart-count').textContent = totalQty;
    document.getElementById('cart-subtotal-label').textContent = formatEGP(subtotal);

    if (threshold <= 0) {
      freeBar.innerHTML = '';
    } else if (subtotal >= threshold) {
      freeBar.innerHTML = `<div class="text-emerald-600 flex items-center gap-1.5"><i class="fa-solid fa-circle-check"></i>مبروك! حصلت على شحن مجاني لطلبك 🎉</div>`;
    } else {
      const remain = threshold - subtotal;
      const pct = Math.min(100, Math.round((subtotal / threshold) * 100));
      freeBar.innerHTML = `
        <div class="mb-1.5">أضف منتجات بقيمة <strong class="text-brand">${formatEGP(remain)}</strong> للحصول على شحن مجاني!</div>
        <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
          <div class="h-full bg-brand rounded-full transition-all" style="width:${pct}%"></div>
        </div>`;
    }

    if (!state.cart.length) {
      listEl.innerHTML = `
        <div class="text-center py-14">
          <i class="fa-solid fa-bag-shopping text-4xl text-slate-300 mb-3"></i>
          <div class="font-extrabold text-slate-700">سلة المشتريات فارغة</div>
          <p class="text-xs text-slate-400 mt-1">تصفح المنتجات وأضف ما يعجبك هنا</p>
        </div>`;
      footerEl.classList.add('hidden');
      return;
    }

    footerEl.classList.remove('hidden');
    listEl.innerHTML = state.cart.map(item => `
      <div class="flex gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
        <img src="${escapeHTML(item.image)}" onerror="handleImgError(this, '${escapeHTML(item.name)}')" class="w-16 h-16 rounded-xl object-cover shrink-0 bg-white border border-slate-200" />
        <div class="flex-1 min-w-0">
          <div class="text-xs sm:text-sm font-extrabold text-slate-900 truncate">${escapeHTML(item.name)}</div>
          <div class="text-[11px] text-slate-500 font-semibold mt-0.5">
            ${[item.color, item.size].filter(Boolean).map(escapeHTML).join(' • ') || 'افتراضي'}
          </div>
          <div class="flex items-center justify-between mt-2">
            <span class="text-sm font-black text-brand">${formatEGP(item.unitPrice * item.qty)}</span>
            <div class="flex items-center gap-1.5">
              <button onclick="updateCartQty('${escapeHTML(item.key)}', -1)" class="w-7 h-7 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100">-</button>
              <span class="text-xs font-extrabold w-5 text-center">${item.qty}</span>
              <button onclick="updateCartQty('${escapeHTML(item.key)}', 1)" class="w-7 h-7 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold hover:bg-slate-100">+</button>
              <button onclick="removeCartItem('${escapeHTML(item.key)}')" class="w-7 h-7 rounded-lg text-rose-500 hover:bg-rose-50 mr-1"><i class="fa-solid fa-trash-can text-xs"></i></button>
            </div>
          </div>
        </div>
      </div>`).join('');
  }

  async function updateCartQty(key, delta) {
    const item = state.cart.find(c => c.key === key);
    if (!item) return;
    if (delta > 0) {
      const prod = state.products.find(p => p.id === item.productId);
      const avail = prod ? getAvailableStockForSelection(prod, item.color, item.size) : item.qty;
      if (item.qty + delta > avail) {
        item.qty = Math.max(1, avail);
        showToast(`⚠️ أقصى كمية متاحة بالمخزون من هذا الصنف هي (${avail}) قطعة فقط!`, 'error');
        await saveCart();
        renderCartDrawer();
        return;
      }
    }
    item.qty += delta;
    if (item.qty <= 0) {
      state.cart = state.cart.filter(c => c.key !== key);
    }
    await saveCart();
    renderCartDrawer();
  }

  async function removeCartItem(key) {
    state.cart = state.cart.filter(c => c.key !== key);
    await saveCart();
    renderCartDrawer();
  }

  function openCartCheckoutModal() {
    if (!state.cart.length) return;
    closeCartDrawer();
    state.ccAppliedCoupon = null;
    document.getElementById('cc-coupon-input').value = '';
    document.getElementById('cc-coupon-msg').classList.add('hidden');
    document.getElementById('cc-payment').value = 'الدفع عند الاستلام';
    renderPaymentHint('cc-payment', 'cc-payment-hint');
    populateGovSelect('cc-gov');
    syncCustomerForms('qo', 'cc');
    autofillCustomerForm('cc');
    recalcCartCheckoutSummary();
    document.getElementById('cart-checkout-modal').classList.remove('hidden');
  }

  function closeCartCheckoutModal() {
    try {
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onModalClosed === 'function') {
        window.BayanAbandonedCartTracker.onModalClosed();
      }
    } catch (_) { }
    document.getElementById('cart-checkout-modal').classList.add('hidden');
  }

  function applyCartCoupon() {
    const code = document.getElementById('cc-coupon-input').value.trim().toUpperCase();
    const msg = document.getElementById('cc-coupon-msg');
    msg.classList.remove('hidden');
    if (!code) {
      state.ccAppliedCoupon = null;
      msg.className = 'text-[11px] font-bold mt-1 text-slate-500';
      msg.textContent = 'تم إلغاء الكوبون';
      recalcCartCheckoutSummary();
      return;
    }
    const subtotal = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    const res = validateCoupon(code, subtotal);
    if (!res.ok) {
      state.ccAppliedCoupon = null;
      msg.className = 'text-[11px] font-bold mt-1 text-rose-600';
      msg.textContent = res.msg;
    } else {
      state.ccAppliedCoupon = res.coupon;
      msg.className = 'text-[11px] font-bold mt-1 text-emerald-600';
      msg.textContent = `تم تطبيق (${res.coupon.code})`;
    }
    recalcCartCheckoutSummary();
  }

  function getCartCheckoutCalculation() {
    const subtotal = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    let couponDiscount = 0;
    if (state.ccAppliedCoupon) {
      couponDiscount = state.ccAppliedCoupon.type === 'percent'
        ? Math.round(subtotal * (state.ccAppliedCoupon.value / 100))
        : Math.min(subtotal, state.ccAppliedCoupon.value);
    }
    const afterDisc = Math.max(0, subtotal - couponDiscount);
    const govId = document.getElementById('cc-gov').value;
    const gov = resolveShippingChoice(govId);
    const threshold = Number(state.settings.freeShippingThreshold ?? 1500);
    const isFreeShipping = gov.selected && !gov.shippingTbd && threshold > 0 && afterDisc >= threshold;
    const shippingFee = isFreeShipping ? 0 : Number(gov.fee || 0);
    const isPrepaidMandatory = state.settings.prepaidShippingMode === 'mandatory' && shippingFee > 0;
    const prepaidShipping = isPrepaidMandatory ? shippingFee : 0;
    const codDueAmount = isPrepaidMandatory ? afterDisc : (afterDisc + shippingFee);
    const totalWithShipping = afterDisc + shippingFee;
    return { subtotal, couponDiscount, shippingFee, prepaidShipping, codDueAmount, totalWithShipping, isPrepaidMandatory, total: codDueAmount, govName: gov.name, govSelected: gov.selected, shippingTbd: gov.shippingTbd, isFreeShipping };
  }

  function recalcCartCheckoutSummary() {
    const calc = getCartCheckoutCalculation();
    document.getElementById('cc-sum-subtotal').textContent = formatEGP(calc.subtotal);
    const cRow = document.getElementById('cc-sum-coupon-row');
    if (calc.couponDiscount > 0) {
      cRow.classList.remove('hidden');
      cRow.classList.add('flex');
      document.getElementById('cc-sum-coupon').textContent = `-${formatEGP(calc.couponDiscount)}`;
    } else {
      cRow.classList.add('hidden');
      cRow.classList.remove('flex');
    }
    document.getElementById('cc-sum-shipping').innerHTML = !calc.govSelected
      ? '<span class="text-slate-500 font-black">اختر المحافظة / المنطقة لحساب الشحن</span>'
      : calc.shippingTbd
        ? '<span class="text-amber-700 font-black">يُؤكد عند التواصل</span>'
        : calc.isFreeShipping
          ? '<span class="text-emerald-600 font-black">مجاني 🎉</span>'
          : (calc.isPrepaidMandatory
            ? `<span class="text-amber-700 font-black">${formatEGP(calc.shippingFee)} (يُسدد مقدماً — مخصوم من الاستلام)</span>`
            : formatEGP(calc.shippingFee));
    document.getElementById('cc-sum-total').textContent = calc.isPrepaidMandatory
      ? `${formatEGP(calc.codDueAmount)} (المطلوب عند الاستلام)`
      : formatEGP(calc.total);
    renderPaymentHint('cc-payment', 'cc-payment-hint');
  }

  async function submitCartCheckout(e) {
    e.preventDefault();
    if (state.submittingOrder || !state.cart.length) return;

    const ccCalcPre = getCartCheckoutCalculation();
    const minOrderAmt = Math.max(0, Number(state.settings.minOrderAmount || 0));
    if (minOrderAmt > 0 && (ccCalcPre.subtotal - ccCalcPre.couponDiscount) < minOrderAmt) {
      showToast(`⚠️ عذراً، الحد الأدنى لإتمام الطلب في المتجر هو ${formatEGP(minOrderAmt)} — أضف منتجات أخرى للسلة لإكمال المبلغ`, 'error');
      return;
    }

    const name = document.getElementById('cc-name').value.trim();
    const phone1 = document.getElementById('cc-phone').value.trim();
    const phone2 = document.getElementById('cc-alt-phone').value.trim();
    const address = document.getElementById('cc-address').value.trim();
    const paymentMethod = document.getElementById('cc-payment').value;

    if (!isValidEgyptPhone(phone1)) {
      showToast('يرجى إدخال رقم موبايل مصري صحيح (11 رقم يبدأ بـ 01)', 'error');
      document.getElementById('cc-phone').focus();
      return;
    }

    if (!getCartCheckoutCalculation().govSelected) {
      showToast('اختر المحافظة / المنطقة الأول عشان نحسب الشحن صح', 'error');
      document.getElementById('cc-gov').focus();
      return;
    }

    // 🛡️ تحقق صارم من رصيد كل صنف/مقاس/لون في السلة قبل تأكيد الطلب
    for (const ci of state.cart) {
      const p = state.products.find(x => x.id === ci.productId);
      if (!p) continue;
      const avail = getAvailableStockForSelection(p, ci.color, ci.size);
      if (avail <= 0 || (Number(ci.qty) || 1) > avail) {
        showToast(`⚠️ عذراً، المتاح حالياً من «${ci.name}» (${ci.size || 'موحد'}) هو (${avail}) قطعة فقط`, 'error');
        return;
      }
    }

    const calc = getCartCheckoutCalculation();
    const orderId = await generateNextOrderId();
    const nowIso = new Date().toISOString();

    const order = {
      shop_id: state.shopId,
      id: orderId,
      orderNumber: Number(orderId) || 1,
      trackingCode: generateTrackingCode(),
      cancelRequestStatus: '',
      customerName: name,
      phone1,
      phone2,
      city: calc.govName,
      address,
      notes: '',
      date: nowIso,
      createdAt: nowIso,
      status: 'new',
      deliveryFee: calc.shippingFee,
      shippingFee: calc.shippingFee,
      discountAmount: calc.couponDiscount,
      couponDiscount: calc.couponDiscount || 0,
      couponCode: state.ccAppliedCoupon ? state.ccAppliedCoupon.code : '',
      couponType: state.ccAppliedCoupon ? (state.ccAppliedCoupon.type || 'fixed') : '',
      couponValue: state.ccAppliedCoupon ? Number(state.ccAppliedCoupon.value || 0) : 0,
      subtotal: calc.subtotal,
      totalWithShipping: calc.totalWithShipping,
      isPrepaidShipping: calc.isPrepaidMandatory,
      shippingTbd: Boolean(calc.shippingTbd),
      prepaidShipping: calc.prepaidShipping,
      codDueAmount: calc.codDueAmount,
      grandTotal: calc.total,
      paymentMethod,
      items: state.cart.map(i => ({
        productId: i.productId,
        pos_id: i.pos_id || '',
        code: i.code || '',
        barcode: i.barcode || '',
        name: i.name,
        image: i.image || '',
        size: i.size || '',
        color: i.color || '',
        qty: i.qty,
        price: i.unitPrice,
        unitPrice: i.unitPrice,
        total: i.unitPrice * i.qty
      }))
    };

    const btn = document.getElementById('cc-submit-btn');
    state.submittingOrder = true;
    if (btn) btn.disabled = true;

    try {
      saveCustomerProfile({ name, phone1, phone2, address, govId: document.getElementById('cc-gov').value, city: calc.govName, paymentMethod });
      await saveOrderToFirestore(order);
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.markOrderCompleted === 'function') {
        await window.BayanAbandonedCartTracker.markOrderCompleted(order);
      }
      state.cart = [];
      await saveCart();
      closeCartCheckoutModal();
      document.getElementById('cart-checkout-form').reset();
      showOrderSuccessModal(order);
    } catch (err) {
      console.error('Cart checkout error:', err);
      showToast((err && err.message && err.message.includes('⚠️')) ? err.message : 'حدث خطأ أثناء إرسال الطلب، يرجى المحاولة مرة أخرى', 'error');
    } finally {
      state.submittingOrder = false;
      if (btn) btn.disabled = false;
    }
  }

  /* =========================================================================
   * 9. ORDER SUCCESS, TRACKING & WISHLIST MODALS
   * ========================================================================= */
  function resolveStoreOrderPrepaid(order) {
    const items = Array.isArray(order && order.items) ? order.items : [];
    const sub = Number(order && order.subtotal) || items.reduce((s, it) => s + ((Number(it.unitPrice || it.price) || 0) * (Number(it.qty) || 1)), 0);
    const disc = Number(order && order.discountAmount) || 0;
    const ship = Number(order && (order.deliveryFee ?? order.shippingFee)) || 0;
    const netProd = Math.max(0, sub - disc);
    const totalWithShip = Math.max(0, netProd + ship);
    const grand = (order && order.grandTotal !== undefined && order.grandTotal !== null) ? Number(order.grandTotal) : totalWithShip;
    const isPrepaid = Boolean((order && (order.isPrepaidShipping || Number(order.prepaidShipping || 0) > 0)) || (ship > 0 && Math.abs(grand - netProd) < 0.01 && totalWithShip > grand + 0.01));
    const prepaidShip = isPrepaid ? (Number(order && order.prepaidShipping) > 0 ? Number(order.prepaidShipping) : ship) : 0;
    const codDue = isPrepaid ? Math.max(0, totalWithShip - prepaidShip) : grand;
    return { sub, disc, ship, totalWithShip, isPrepaid, prepaidShip, codDue };
  }

  function showOrderSuccessModal(order) {
    const bd = resolveStoreOrderPrepaid(order);
    document.getElementById('success-order-id').textContent = order.id;
    const _tc = document.getElementById('success-tracking-code'); if (_tc) _tc.textContent = order.trackingCode || '';
    document.getElementById('success-order-name').textContent = order.customerName;
    document.getElementById('success-order-total').textContent = bd.isPrepaid
      ? `${formatEGP(bd.codDue)} (المتبقي عند الاستلام • شحن مقدم -${formatEGP(bd.prepaidShip)})`
      : formatEGP(order.grandTotal);

    const waNum = formatWhatsAppNumber(state.settings.whatsappNumber);
    const waLink = document.getElementById('success-wa-link');
    if (waNum && waLink) {
      const itemsLines = (Array.isArray(order.items) ? order.items : []).map((it, idx) =>
        `${idx + 1}. ${it.name}${it.size ? ` (مقاس: ${it.size})` : ''}${it.color ? ` - لون: ${it.color}` : ''} × ${it.qty || 1}`
      ).join('\n');
      const moneyLines = bd.isPrepaid
        ? `🧾 إجمالي الفاتورة شامل الشحن: ${formatEGP(bd.totalWithShip)}\n💳 شحن مدفوع مقدماً: -${formatEGP(bd.prepaidShip)}\n💰 المطلوب عند الاستلام: ${formatEGP(bd.codDue)}`
        : `💰 الإجمالي النهائي: ${formatEGP(order.grandTotal)}`;
      const msg = `مرحباً ${state.settings.storeName || 'المتجر'} 👋\n` +
        `أريد تأكيد طلبي الجديد رقم: #${order.orderNumber || order.id}\n` +
        (order.trackingCode ? `🔐 كود التتبع السري: ${order.trackingCode}\n` : '') +
        `👤 الاسم: ${order.customerName}\n` +
        `📱 الموبايل: ${order.phone1 || ''}\n` +
        `📍 العنوان: ${order.city || ''} - ${order.address || ''}\n` +
        (itemsLines ? `📦 الأصناف:\n${itemsLines}\n` : '') +
        moneyLines;
      const waUrl = `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`;
      waLink.href = waUrl;
      waLink.classList.remove('hidden');
      // فتح واتساب تلقائياً بعد ثانية لتأكيد الطلب مباشرة مع التاجر
      setTimeout(() => {
        try { window.open(waUrl, '_blank', 'noopener'); } catch (_) { }
      }, 900);
    } else if (waLink) {
      waLink.classList.add('hidden');
    }
    document.getElementById('order-success-modal').classList.remove('hidden');
  }

  function closeOrderSuccessModal() {
    document.getElementById('order-success-modal').classList.add('hidden');
  }

  let _trackUnsubscribe = null;
  let _myOrdersUnsubscribes = [];
  function stopMyOrdersListeners() {
    _myOrdersUnsubscribes.forEach(fn => { try { fn(); } catch (_) { } });
    _myOrdersUnsubscribes = [];
  }
  function openTrackOrderModal() {
    document.getElementById('track-order-modal').classList.remove('hidden');
    renderMyOrders();
  }
  function renderMyOrders() {
    const area = document.getElementById('my-orders-area');
    const profileBox = document.getElementById('my-orders-profile');
    const fallback = document.getElementById('track-fallback-details');
    const phoneInput = document.getElementById('track-phone-input');
    if (!area) return;
    loadCustomerProfile();
    const prof = state.customerProfile || {};
    if (phoneInput && prof.phone1 && !phoneInput.value) phoneInput.value = prof.phone1;
    if (profileBox) {
      if (prof.name || prof.phone1) {
        profileBox.classList.remove('hidden');
        profileBox.innerHTML = `<div class="font-black text-slate-950">أهلاً ${escapeHTML(prof.name || 'بيك')} 👋</div>
          <div class="text-xs font-bold text-slate-600 mt-0.5">${escapeHTML(prof.phone1 || '')}${prof.city ? ' • ' + escapeHTML(prof.city) : ''} — بياناتك وطلباتك محفوظة على السيرفر وتتملى لوحدها في أي طلب جديد</div>`;
      } else profileBox.classList.add('hidden');
    }
    const saved = loadMyOrders().sort((a, b) =>
      String(b.date || b.createdAt || b.savedAt || '').localeCompare(String(a.date || a.createdAt || a.savedAt || '')));
    stopMyOrdersListeners();
    if (!saved.length) {
      area.innerHTML = `<div class="text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">
        <div class="text-3xl mb-2">🧾</div>
        <div class="font-extrabold text-sm text-slate-800">لسه مفيش طلبات ظاهرة هنا</div>
        <div class="text-xs text-slate-500 mt-1">أول ما تعمل طلب هيتحفظ على السيرفر ويظهر هنا بحالته، ولو غيّرت الجهاز استرجعه مرة واحدة بكود تتبع ورقم موبايلك</div>
      </div>`;
      if (fallback) fallback.open = true;
      return;
    }
    if (fallback) fallback.open = false;
    // العرض فوري من المحفوظ على الجهاز، وبعدين الحالة تتحدث لحظياً
    area.innerHTML = renderOrderCards(saved.map(o => ({ ...o, _trackingDocId: o.trackingCode || '' })));
    const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
    if (!db) return;
    saved.filter(o => o.trackingCode).forEach(savedOrder => {
      const unsub = db.collection('order_tracking').doc(savedOrder.trackingCode).onSnapshot(async snap => {
        if (!snap.exists) return; // مستند التتبع لسه بيتعوض من اللوحة: نفضل على المحفوظ
        const data = snap.data() || {};
        // تأكد إن الكود ده مربوط برقم الزبون المحفوظ قبل ما نعرض أي تحديث
        const hash = await trackingPhoneHash(savedOrder.trackingCode, savedOrder.phone1 || prof.phone1 || '');
        if (!hash || data.phoneHash !== hash) return;
        const before = JSON.stringify(loadMyOrders().find(o => o.trackingCode === savedOrder.trackingCode) || {});
        rememberMyOrder({ ...data, id: data.orderId || savedOrder.id, trackingCode: savedOrder.trackingCode }, savedOrder.phone1);
        const after = JSON.stringify(loadMyOrders().find(o => o.trackingCode === savedOrder.trackingCode) || {});
        const modal = document.getElementById('track-order-modal');
        if (before !== after && modal && !modal.classList.contains('hidden')) {
          const fresh = loadMyOrders().sort((a, b) =>
            String(b.date || b.createdAt || b.savedAt || '').localeCompare(String(a.date || a.createdAt || a.savedAt || '')));
          area.innerHTML = renderOrderCards(fresh.map(o => ({ ...o, _trackingDocId: o.trackingCode || '' })));
        }
      }, () => { });
      _myOrdersUnsubscribes.push(unsub);
    });
    // الأصل على السيرفر: حدّث ملف العميل وكل طلباته منه، والجهاز عرض سريع بس.
    if (prof.customerId && prof.phone1 && window._myOrdersServerRefreshKey !== prof.customerId + '|' + saved.length) {
      window._myOrdersServerRefreshKey = prof.customerId + '|' + saved.length;
      restoreCustomerFromServer(db, prof.customerId, prof.phone1).then(res => {
        const modal = document.getElementById('track-order-modal');
        if (res && modal && !modal.classList.contains('hidden')) renderMyOrders();
      }).catch(() => { });
    }
  }
  async function requestOrderCancellation(orderId, trackingCode) {
    if (!orderId) return;
    if (!confirm(`هل تريد إرسال طلب إلغاء للطلب #${orderId}؟\nسيصل الطلب للمحل للمراجعة، ولن يُلغى الطلب إلا بعد موافقة المحل.`)) return;
    const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
    if (!db) { showToast('⚠️ تعذر الاتصال بالخادم حالياً', 'error'); return; }
    try {
      const upd = { cancelRequestStatus: 'pending', cancelRequestedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      await db.collection('orders').doc(String(orderId)).update(upd);
      if (trackingCode) {
        try { await db.collection('order_tracking').doc(trackingCode).update(upd); } catch (_) { }
      }
      showToast('✅ وصل طلب الإلغاء للمحل، وسيتم مراجعته');
      if (loadMyOrders().length) renderMyOrders();
      else {
        const form = document.querySelector('#track-order-modal form');
        if (form) form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    } catch (err) {
      showToast('تعذر إرسال طلب الإلغاء حالياً، تواصل مع المحل واتساب', 'error');
    }
  }
  // توافق مع أي زر قديم: لا حذف فوري بعد الآن
  async function cancelAndDeleteCustomerOrder(orderId) { return requestOrderCancellation(orderId, ''); }

  function closeTrackOrderModal() {
    stopMyOrdersListeners();
    if (_trackUnsubscribe) { try { _trackUnsubscribe(); } catch (_) { } _trackUnsubscribe = null; }
    document.getElementById('track-order-modal').classList.add('hidden');
  }

  function renderOrderCards(matches) {
    const steps = [
        { label: 'تم الاستلام', icon: 'fa-clipboard-check' },
        { label: 'قيد التجهيز', icon: 'fa-box-open' },
        { label: 'تم الشحن', icon: 'fa-truck-fast' },
        { label: 'تم التسليم', icon: 'fa-circle-check' }
      ];

    return `<div class="space-y-3 pl-1">` + matches.map(ord => {
        const st = STATUS_MAP[ord.status] || STATUS_MAP.new;
        const items = Array.isArray(ord.items) ? ord.items : [];
        const totalPieces = items.reduce((s, x) => s + (Number(x.qty) || 1), 0);
        const dtStr = (ord.date || ord.createdAt)
          ? new Date(ord.date || ord.createdAt).toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })
          : '';
        const itemsHtml = items.map((i, idx) => `
          <div class="flex items-center justify-between gap-2 py-2 px-2.5 rounded-xl bg-white border border-slate-100 text-xs">
            <div class="min-w-0 flex-1">
              <div class="font-extrabold text-slate-800 truncate">${idx + 1}. ${escapeHTML(i.name || 'منتج')}</div>
              <div class="flex flex-wrap items-center gap-1 mt-0.5 text-[10px] font-bold text-slate-500">
                ${i.size ? `<span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">مقاس: ${escapeHTML(i.size)}</span>` : ''}
                ${i.color ? `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">لون: ${escapeHTML(i.color)}</span>` : ''}
              </div>
            </div>
            <div class="text-left shrink-0">
              <div class="font-black text-slate-900">× ${Number(i.qty) || 1}</div>
              ${i.price ? `<div class="text-[10px] text-slate-400 font-bold">${formatEGP(Number(i.price) * (Number(i.qty) || 1))}</div>` : ''}
            </div>
          </div>`).join('');

        const isActiveOrder = !['delivered', 'confirmed', 'cancelled'].includes(String(ord.status || 'new'));
        const openAttr = (isActiveOrder || matches.length === 1) ? 'open' : '';

        return `
          <details ${openAttr} class="group rounded-2xl bg-slate-50 border ${isActiveOrder ? 'border-emerald-300 shadow-xs' : 'border-slate-200'} overflow-hidden">
            <summary class="list-none cursor-pointer p-3.5 sm:p-4 flex items-center justify-between gap-2 select-none hover:bg-slate-100/70 transition">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="font-mono font-black text-sm text-slate-950">🧾 طلب #${escapeHTML(ord.orderNumber || ord.id)}</span>
                  ${dtStr ? `<span class="text-[10px] text-slate-400 font-bold">${escapeHTML(dtStr)}</span>` : ''}
                  ${isActiveOrder ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black">طلب جاري</span>' : ''}
                </div>
                <div class="text-[11px] text-slate-600 font-bold truncate mt-0.5">${escapeHTML(ord.customerName || '')}${ord.city ? ` • ${escapeHTML(ord.city)}` : ''} • <strong class="text-emerald-700">${formatEGP(ord.grandTotal ?? ord.total ?? 0)}</strong></div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold ${st.cls}">${st.label}</span>
                <i class="fa-solid fa-chevron-down text-xs text-slate-400 transition-transform group-open:rotate-180"></i>
              </div>
            </summary>

            <div class="px-3.5 sm:px-4 pb-3.5 sm:pb-4 space-y-3 border-t border-slate-200/80 pt-3">
            ${st.idx >= 0 ? `
              <div class="grid grid-cols-4 gap-1.5 pt-1">
                ${steps.map((s, idx) => `
                  <div class="text-center">
                    <div class="w-7 h-7 mx-auto mb-1 rounded-full flex items-center justify-center text-[11px] ${idx <= st.idx ? 'bg-emerald-600 text-white shadow-xs' : 'bg-slate-200 text-slate-400'}">
                      <i class="fa-solid ${s.icon}"></i>
                    </div>
                    <div class="text-[10px] font-extrabold leading-tight ${idx <= st.idx ? 'text-slate-900' : 'text-slate-400'}">${s.label}</div>
                  </div>`).join('')}
              </div>` : ''}

            <div class="pt-2 border-t border-slate-200 space-y-2">
              <div class="flex items-center justify-between text-[11px] font-extrabold text-slate-600">
                <span>📦 الأصناف (${items.length} موديل • ${totalPieces} قطعة)</span>
                ${items.length > 3 ? '<span class="text-[10px] text-emerald-700">مرّر للأسفل لعرض الكل ↕️</span>' : ''}
              </div>
              <div class="space-y-1.5 max-h-48 overflow-y-auto pl-1">
                ${itemsHtml}
              </div>
              <div class="pt-2 border-t border-slate-200 space-y-1 text-xs">
                ${Number(ord.discountAmount || 0) > 0 ? `<div class="flex justify-between text-rose-600 font-bold"><span>الخصم:</span><span>-${formatEGP(ord.discountAmount)}</span></div>` : ''}
                ${Number(ord.deliveryFee ?? ord.shippingFee ?? 0) > 0 ? `<div class="flex justify-between text-slate-500 font-bold"><span>الشحن:</span><span>${formatEGP(ord.deliveryFee ?? ord.shippingFee)}</span></div>` : ''}
                ${(() => {
            const bd = resolveStoreOrderPrepaid(ord);
            if (bd.isPrepaid) {
              return `
                      <div class="flex justify-between text-slate-700 font-extrabold"><span>إجمالي الطلب شامل الشحن:</span><span>${formatEGP(bd.totalWithShip)}</span></div>
                      <div class="flex justify-between text-amber-700 font-extrabold"><span>💳 مدفوع مصاريف الشحن مقدماً:</span><span>-${formatEGP(bd.prepaidShip)}</span></div>
                      <div class="flex justify-between text-sm font-black text-slate-950 pt-0.5">
                        <span>المطلوب عند الاستلام:</span>
                        <span class="text-emerald-700">${formatEGP(bd.codDue)}</span>
                      </div>`;
            }
            return `
                    <div class="flex justify-between text-sm font-black text-slate-950 pt-0.5">
                      <span>الإجمالي النهائي:</span>
                      <span class="text-emerald-700">${formatEGP(ord.grandTotal ?? ord.total ?? 0)}</span>
                    </div>`;
          })()}
                ${ord.cancelRequestStatus === 'pending' ? `
                <div class="pt-2.5 mt-2 border-t border-slate-200 text-center text-xs font-extrabold text-amber-700 bg-amber-50 rounded-xl py-2">⏳ طلب الإلغاء وصل للمحل وقيد المراجعة</div>` : ''}
                ${ord.cancelRequestStatus === 'rejected' ? `
                <div class="pt-2.5 mt-2 border-t border-slate-200 text-center text-xs font-extrabold text-slate-600 bg-slate-100 rounded-xl py-2">طلب الإلغاء لم تتم الموافقة عليه، تواصل مع المحل واتساب</div>` : ''}
                <div class="pt-2.5 mt-2 border-t border-slate-200 flex flex-wrap justify-between gap-2">
                  ${formatWhatsAppNumber(state.settings.whatsappNumber) ? `<a target="_blank" rel="noopener" href="https://wa.me/${formatWhatsAppNumber(state.settings.whatsappNumber)}?text=${encodeURIComponent('مرحباً، أسأل عن طلبي رقم #' + (ord.orderNumber || ord.id))}" class="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold flex items-center gap-1.5"><i class="fa-brands fa-whatsapp"></i><span>اسأل عن طلبك واتساب</span></a>` : '<span></span>'}
                  ${['new', 'pending', ''].includes(String(ord.status || 'new')) && ord.cancelRequestStatus !== 'pending' ? `
                  <button type="button" onclick="requestOrderCancellation('${escapeHTML(ord.id)}','${escapeHTML(ord.trackingCode || ord._trackingDocId || '')}')"
                    class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold transition flex items-center gap-1.5">
                    <i class="fa-solid fa-ban"></i>
                    <span>طلب إلغاء الطلب</span>
                  </button>` : ''}
                </div>
              </div>
            </div>
            </div>
          </details>`;
      }).join('') + `</div>`;
  }

  async function searchTrackOrder(e) {
    e.preventDefault();
    const q = document.getElementById('track-query-input').value.trim();
    const phoneEl = document.getElementById('track-phone-input');
    const phone = phoneEl ? phoneEl.value.trim() : '';
    const area = document.getElementById('track-results-area');
    if (!q || !phone) return;

    area.innerHTML = '<div class="text-center py-6 text-xs text-slate-500 font-bold"><i class="fa-solid fa-spinner fa-spin ml-1"></i>جاري البحث عن طلبك...</div>';

    try {
      const db = typeof getBayanDb === 'function' ? getBayanDb() : null;
      if (!db) throw new Error('offline');

      const foundMap = new Map();
      const qClean = q.replace(/^#/, '').trim();
      const qUpper = qClean.toUpperCase();

      const entered = normalizePhoneDigits(phone);
      // 1) كود التتبع السري أولاً (جلب مستند واحد بالكود، من غير قائمة)
      if (/^TRK-?[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(qUpper)) {
        const code = qUpper.includes('-') ? qUpper : `TRK-${qUpper.slice(3, 7)}-${qUpper.slice(7)}`;
        try {
          const tDoc = await db.collection('order_tracking').doc(code).get();
          if (tDoc.exists) {
            const data = tDoc.data() || {};
            const hash = await trackingPhoneHash(code, phone);
            if (entered && hash && data.phoneHash === hash) {
              foundMap.set(data.orderId || tDoc.id, { id: data.orderId || tDoc.id, ...data, _trackingDocId: tDoc.id });
            }
          }
        } catch (trackErr) {
          // مستند التتبع غير موجود/غير متاح: نكمل من غير ما البحث كله يقع
          console.warn('tracking lookup', trackErr);
        }
      }
      // 2) رقم الطلب مع الموبايل (للطلبات القديمة بدون كود)
      // قراءة الطلبات مباشرة ممنوعة للزائر في قواعد الأمان، فرفضها هنا
      // معناه «لا توجد نتيجة» وليس عطلاً في الخادم.
      if (!foundMap.size && !/^TRK-/.test(qUpper)) {
        try {
          const byIdDoc = await db.collection('orders').doc(qUpper).get();
          if (byIdDoc.exists) {
            const data = byIdDoc.data() || {};
            if (entered && (normalizePhoneDigits(data.phone1) === entered || normalizePhoneDigits(data.phone2) === entered)) {
              foundMap.set(byIdDoc.id, { id: byIdDoc.id, ...data });
            }
          }
        } catch (orderErr) {
          if (!orderErr || orderErr.code !== 'permission-denied') throw orderErr;
        }
      }

      const matches = Array.from(foundMap.values()).sort((a, b) =>
        String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))
      );

      if (!matches.length) {
        area.innerHTML = `
          <div class="text-center py-8 bg-slate-50 rounded-2xl border border-slate-200">
            <i class="fa-solid fa-circle-xmark text-3xl text-rose-400 mb-2"></i>
            <div class="font-extrabold text-sm text-slate-800">لم يتم العثور على طلبات مطابقة</div>
            <div class="text-xs text-slate-500 mt-1">تأكد من رقم الطلب ورقم الموبايل المسجل وحاول مرة أخرى</div>
          </div>`;
        return;
      }

      // كود تتبع واحد + الرقم يسترجع سجل العميل كله من السيرفر بعد مسح البيانات.
      const linkedCustomerId = (matches.find(m => m.customerId) || {}).customerId || '';
      if (linkedCustomerId) {
        const restored = await restoreCustomerFromServer(db, linkedCustomerId, phone);
        if (restored && restored.orders.length) {
          const byCode = new Map(matches.map(m => [m.trackingCode || m._trackingDocId || String(m.id), m]));
          restored.orders.forEach(o => byCode.set(o.trackingCode || String(o.id), { ...o, _trackingDocId: o.trackingCode || '' }));
          matches.length = 0;
          matches.push(...Array.from(byCode.values()).sort((a, b) => String(b.date || b.createdAt || '').localeCompare(String(a.date || a.createdAt || ''))));
        }
      }
      matches.forEach(m => rememberMyOrder(m, phone));
      area.innerHTML = renderOrderCards(matches);
      renderMyOrders();
      // تحديث حي: أي تغيير حالة من اللوحة يسمع على طول
      if (_trackUnsubscribe) { try { _trackUnsubscribe(); } catch (_) { } _trackUnsubscribe = null; }
      const liveOrd = matches[0];
      if (liveOrd) {
        const liveRef = liveOrd._trackingDocId
          ? db.collection('order_tracking').doc(liveOrd._trackingDocId)
          : db.collection('orders').doc(String(liveOrd.id));
        let firstSnap = true;
        _trackUnsubscribe = liveRef.onSnapshot(snap => {
          if (firstSnap) { firstSnap = false; return; }
          if (!snap.exists) return;
          const form = document.querySelector('#track-order-modal form');
          if (form && !document.getElementById('track-order-modal').classList.contains('hidden')) {
            form.dispatchEvent(new Event('submit', { cancelable: true }));
          }
        }, () => { });
      }
    } catch (err) {
      console.error('Track order error:', err);
      area.innerHTML = '<div class="text-center py-6 text-xs text-rose-600 font-bold">تعذر الاتصال بالخادم حالياً، يرجى المحاولة لاحقاً</div>';
    }
  }

  async function toggleWishlist(productId) {
    const exists = state.wishlist.some(w => w.id === productId);
    if (exists) {
      state.wishlist = state.wishlist.filter(w => w.id !== productId);
      showToast('تمت الإزالة من المفضلة', 'info');
    } else {
      state.wishlist.push({ id: productId, addedAt: Date.now() });
      showToast('تمت الإضافة إلى المفضلة ❤️');
    }
    await saveWishlist();
    renderProductsGrid();
    renderPdWishlistBtn();
  }

  function toggleCurrentProductWishlist() {
    if (!state.currentProduct) return;
    toggleWishlist(state.currentProduct.id);
  }

  function renderPdWishlistBtn() {
    const btn = document.getElementById('pd-wishlist-btn');
    if (!btn || !state.currentProduct) return;
    const isWished = state.wishlist.some(w => w.id === state.currentProduct.id);
    btn.className = `w-9 h-9 rounded-xl border flex items-center justify-center transition ${isWished ? 'border-brand bg-rose-50 text-brand' : 'border-slate-200 hover:bg-rose-50 text-slate-600'
      }`;
    btn.innerHTML = `<i class="${isWished ? 'fa-solid' : 'fa-regular'} fa-heart"></i>`;
  }

  function openWishlistModal() {
    const area = document.getElementById('wishlist-items-area');
    const wishedProds = state.wishlist
      .map(w => state.products.find(p => p.id === w.id))
      .filter(Boolean);

    if (!wishedProds.length) {
      area.innerHTML = `
        <div class="text-center py-10">
          <i class="fa-regular fa-heart text-4xl text-slate-300 mb-2"></i>
          <div class="font-bold text-slate-700 text-sm">قائمة المفضلة فارغة</div>
        </div>`;
    } else {
      area.innerHTML = wishedProds.map(p => `
        <div class="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
          <img src="${escapeHTML((p.images && p.images[0]) || '')}" onerror="handleImgError(this, '${escapeHTML(p.name)}')" class="w-16 h-16 rounded-xl object-cover bg-white shrink-0" />
          <div class="flex-1 min-w-0">
            <div class="font-extrabold text-sm text-slate-900 truncate">${escapeHTML(p.name)}</div>
            <div class="text-brand font-black text-sm mt-0.5">${formatEGP(p.price)}</div>
          </div>
          <div class="flex items-center gap-1.5">
            <button onclick="closeWishlistModal(); openProductDetail('${escapeHTML(p.id)}')" class="btn-brand px-3 py-2 rounded-xl text-xs font-extrabold">اطلب</button>
            <button onclick="toggleWishlist('${escapeHTML(p.id)}'); openWishlistModal()" class="w-8 h-8 rounded-xl bg-white border border-slate-200 text-rose-500"><i class="fa-solid fa-trash-can text-xs"></i></button>
          </div>
        </div>`).join('');
    }
    document.getElementById('wishlist-modal').classList.remove('hidden');
  }

  function closeWishlistModal() {
    document.getElementById('wishlist-modal').classList.add('hidden');
  }

  /* =========================================================================
   * 10. BOOTSTRAP
   * ========================================================================= */
  async function initStorefront() {
    state.shopId = typeof getActiveShopId === 'function' ? getActiveShopId() : 'SHOP_DEMO';
    // زرار الرجوع يقفل المنتج المفتوح بدل ما يخرج من المتجر
    window.addEventListener('popstate', () => {
      const modal = document.getElementById('product-detail-modal');
      const prodParam = new URLSearchParams(window.location.search || '').get('prod');
      state._fromPopState = true;
      try {
        if (!prodParam && modal && !modal.classList.contains('hidden')) closeProductDetail();
        else if (prodParam && state.productsLoaded) {
          const target = state.products.find(p => String(p.id) === prodParam || String(p.pos_id) === prodParam || String(p.code) === prodParam);
          if (target && (!state.currentProduct || String(state.currentProduct.id) !== String(target.id) || modal.classList.contains('hidden'))) {
            openProductDetail(target.id);
          }
        }
      } finally { state._fromPopState = false; }
    });
    loadCustomerProfile();
    initSearchHistory();
    initVoiceSearch();
    applyBranding();
    await loadLocalState();
    updateBadges();
    initFirestoreListeners();
    try {
      if (window.BayanAbandonedCartTracker && typeof window.BayanAbandonedCartTracker.onStorefrontReady === 'function') {
        window.BayanAbandonedCartTracker.onStorefrontReady();
      }
    } catch (_) { }
  }

  window.BayanStorefrontBridge = {
    getCart: () => state.cart,
    getCustomerProfile: () => state.customerProfile,
    getSettings: () => state.settings,
    getQuickOrderDraftItem: () => {
      const prod = state.currentProduct;
      if (!prod) return null;
      const unitPrice = getEffectivePrice(prod, state.pdSelectedColor, state.pdSelectedSize);
      return {
        productId: prod.id,
        code: prod.code || '',
        name: prod.name || 'منتج',
        image: resolveColorImage(prod, state.pdSelectedColor) || (prod.images && prod.images[0]) || '',
        color: state.pdSelectedColor || '',
        size: state.pdSelectedSize || '',
        qty: Math.max(1, Number(state.pdSelectedTier) || 1),
        unitPrice
      };
    },
    applyRecoveryCoupon: (code) => {
      const cleanCode = String(code || '').trim().toUpperCase();
      if (!cleanCode) return true;
      const inp = document.getElementById('cc-coupon-input');
      if (inp) inp.value = cleanCode;
      if (!state.coupons || !state.coupons.length) return false;
      applyCartCoupon();
      return Boolean(state.ccAppliedCoupon);
    },
    restoreAbandonedCart: async (data, couponCode) => {
      if (!data || !Array.isArray(data.items) || !data.items.length) return;
      state.cart = data.items.map(it => ({
        key: `${it.productId || it.name}__${it.color || ''}__${it.size || ''}`,
        productId: it.productId || '',
        pos_id: it.pos_id || '',
        code: it.code || '',
        barcode: it.barcode || '',
        name: it.name || 'منتج',
        image: it.image || '',
        color: it.color || '',
        size: it.size || '',
        qty: Math.max(1, Number(it.qty) || 1),
        unitPrice: Math.max(0, Number(it.unitPrice) || 0)
      }));
      if (data.customerName || data.phone1 || data.address) {
        saveCustomerProfile({
          name: data.customerName || '',
          phone1: data.phone1 || '',
          phone2: data.phone2 || '',
          address: data.address || '',
          govId: data.govId || ''
        });
      }
      await saveCart();
      openCartCheckoutModal();
      if (couponCode) {
        window.BayanStorefrontBridge.applyRecoveryCoupon(couponCode);
      }
      showToast('🎉 أهلاً بك مرة أخرى! تم استرجاع سلتك لتكملة الطلب بسهولة', 'success');
    }
  };

  // Expose handlers for inline HTML attributes
  Object.assign(window, {
    clearSearchInput,
    switchTestimonialsTab,
    handleImgError,
    resolveConfirm,
    copyText,
    validateEgyptPhoneInput,
    renderPaymentHint,
    filterByCategory,
    handleSearch,
    handleSort,
    startVoiceSearch,
    handleProductFilter,
    clearProductFilters,
    resetStoreFilters,
    openProductDetail,
    closeProductDetail,
    selectPdImage,
    selectPdColor,
    selectPdSize,
    toggleSizeGuide,
    selectPdTier,
    applyQuickOrderCoupon,
    recalcQuickOrderSummary,
    scrollToQuickForm,
    submitQuickOrder,
    orderViaWhatsApp,
    switchPdTab,
    submitProductReview,
    shareProduct,
    shareCurrentProduct,
    copyCurrentProductLink,
    quickAddToCart,
    loadMoreProducts,
    openCategoriesDrawer,
    selectSmartCategory,
    addCurrentProductToCart,
    openCartDrawer,
    closeCartDrawer,
    updateCartQty,
    removeCartItem,
    openCartCheckoutModal,
    closeCartCheckoutModal,
    applyCartCoupon,
    recalcCartCheckoutSummary,
    submitCartCheckout,
    closeOrderSuccessModal,
    openTrackOrderModal,
    cancelAndDeleteCustomerOrder,
    requestOrderCancellation,
    closeTrackOrderModal,
    searchTrackOrder,
    toggleWishlist,
    toggleCurrentProductWishlist,
    openWishlistModal,
    closeWishlistModal
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStorefront);
  } else {
    initStorefront();
  }
})(window);
