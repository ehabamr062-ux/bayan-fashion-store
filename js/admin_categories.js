// 📂 Bayan Store Admin — إدارة الأقسام والتصنيفات (إضافة / تعديل / حذف) ومزامنتها مع المتجر
(function () {
    window._adminCustomCategories = [];

    function esc(str) {
        if (typeof escapeAdminHtml === 'function') return escapeAdminHtml(str);
        return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }

    async function persistCustomStoreCategories() {
        const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
        if (!db) throw new Error('Firebase غير متاح');
        await db.collection('settings').doc('categories').set({
            list: window._adminCustomCategories,
            updatedAt: new Date().toISOString()
        }, { merge: true });
    }

    function renderCustomStoreCategoriesList() {
        const wrap = document.getElementById('bayanCatManagerList');
        const dl = document.getElementById('bvcQuickCatList');
        if (dl && window._adminCustomCategories.length) {
            dl.innerHTML = window._adminCustomCategories.map(c => `<option value="${esc(c)}">`).join('');
        }
        const prodSel = document.getElementById('inpProdCategory');
        if (prodSel) {
            const cur = prodSel.value;
            window._adminCustomCategories.forEach(c => {
                if (!Array.from(prodSel.options).some(o => o.value === c)) {
                    const opt = document.createElement('option');
                    opt.value = c; opt.textContent = '🏷️ ' + c;
                    prodSel.appendChild(opt);
                }
            });
            if (cur) prodSel.value = cur;
        }
        if (!wrap) return;
        if (!window._adminCustomCategories.length) {
            wrap.innerHTML = '<div style="text-align:center;color:#64748b;padding:20px;font-weight:700;">لا توجد أقسام مضافة بعد — أضف أول قسم بالأعلى.</div>';
            return;
        }
        wrap.innerHTML = window._adminCustomCategories.map((cat, idx) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border:1.5px solid #e2e8f0;border-radius:12px;background:#fff;">
                <span style="font-weight:900;color:#0f172a;font-size:0.92rem;">🏷️ ${esc(cat)}</span>
                <div style="display:flex;gap:6px;">
                    <button type="button" onclick="editCustomStoreCategory(${idx})" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;border-radius:8px;padding:5px 10px;font-weight:800;cursor:pointer;font-size:0.78rem;">✏️ تعديل</button>
                    <button type="button" onclick="deleteCustomStoreCategory(${idx})" style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;border-radius:8px;padding:5px 10px;font-weight:800;cursor:pointer;font-size:0.78rem;">🗑️ حذف</button>
                </div>
            </div>`).join('');
    }

    async function loadCustomStoreCategories() {
        const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
        const set = new Set();
        (typeof adminProductsList !== 'undefined' ? adminProductsList : []).forEach(p => {
            if (p && p.category && p.category !== 'general') set.add(String(p.category).trim());
        });
        if (db) {
            try {
                const doc = await db.collection('settings').doc('categories').get();
                if (doc.exists && Array.isArray(doc.data().list)) {
                    doc.data().list.forEach(c => { if (c && String(c).trim()) set.add(String(c).trim()); });
                }
            } catch (_) { }
        }
        window._adminCustomCategories = Array.from(set);
        renderCustomStoreCategoriesList();
    }

    window.openCategoriesManagerModal = async function () {
        let modal = document.getElementById('bayanCatManagerModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'bayanCatManagerModal';
            modal.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.82);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl;';
            modal.innerHTML = `
                <div style="background:#fff;border-radius:20px;width:95vw;max-width:560px;max-height:86vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 25px 60px rgba(0,0,0,0.45);">
                    <div style="padding:16px 20px;background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff;display:flex;align-items:center;justify-content:space-between;">
                        <div style="font-size:1.1rem;font-weight:900;">📂 إدارة أقسام وتصنيفات المتجر</div>
                        <button type="button" onclick="document.getElementById('bayanCatManagerModal').style.display='none'"
                            style="background:rgba(255,255,255,0.2);border:none;color:#fff;width:34px;height:34px;border-radius:10px;font-size:18px;font-weight:900;cursor:pointer;">✕</button>
                    </div>
                    <div style="padding:14px 18px;background:#f8fafc;border-bottom:1px solid #e2e8f0;display:flex;gap:8px;">
                        <input type="text" id="inpNewCustomCatName" class="form-control" placeholder="اكتب اسم القسم الجديد (مثال: شنط، أحذية، عبايات...)" style="flex:1;font-weight:800;">
                        <button type="button" onclick="addCustomStoreCategory()" class="btn-primary-action" style="background:#059669;border-color:#047857;font-weight:900;">➕ إضافة</button>
                    </div>
                    <div id="bayanCatManagerList" style="padding:14px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;flex:1;"></div>
                </div>`;
            document.body.appendChild(modal);
        }
        modal.style.display = 'flex';
        await loadCustomStoreCategories();
    };

    window.addCustomStoreCategory = async function () {
        const inp = document.getElementById('inpNewCustomCatName');
        const name = (inp && inp.value ? inp.value : '').trim();
        if (!name) return;
        if (!window._adminCustomCategories.includes(name)) {
            window._adminCustomCategories.push(name);
            try {
                await persistCustomStoreCategories();
            } catch (err) {
                window._adminCustomCategories = window._adminCustomCategories.filter(c => c !== name);
                renderCustomStoreCategoriesList();
                if (typeof showFastSaveToast === 'function') showFastSaveToast('⚠️ القسم ما اتحفظش — راجع تسجيل Firebase');
                return;
            }
        }
        if (inp) inp.value = '';
        renderCustomStoreCategoriesList();
        if (typeof showFastSaveToast === 'function') showFastSaveToast(`✅ تمت إضافة قسم «${name}» — هيظهر في المتجر أول ما يبقى فيه منتجات عليه`);
    };

    window.editCustomStoreCategory = async function (idx) {
        const oldName = window._adminCustomCategories[idx];
        if (!oldName) return;
        const newName = (prompt('✏️ اكتب الاسم الجديد للقسم:', oldName) || '').trim();
        if (!newName || newName === oldName) return;
        window._adminCustomCategories[idx] = newName;
        try {
            await persistCustomStoreCategories();
            const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
            if (!db) throw new Error('Firebase غير متاح');
            if (typeof adminProductsList !== 'undefined') {
                // منتجات بيان الكبير اسم القسم الظاهر في categoryName والكود في category، فندور على الاتنين
                const affected = adminProductsList.filter(p =>
                    String(p.category || '').trim() === oldName || String(p.categoryName || '').trim() === oldName);
                for (let i = 0; i < affected.length; i += 20) {
                    await Promise.all(affected.slice(i, i + 20).map(p =>
                        db.collection('products').doc(p.firestoreId || p.id).set({ category: newName, categoryName: newName, updatedAt: new Date().toISOString() }, { merge: true })
                    ));
                }
                affected.forEach(p => { p.category = newName; p.categoryName = newName; });
            }
            if (window.BayanAdminVisibility) await window.BayanAdminVisibility.bumpCatalogVersionInCloud(true);
        } catch (err) {
            window._adminCustomCategories[idx] = oldName;
            renderCustomStoreCategoriesList();
            if (typeof showFastSaveToast === 'function') showFastSaveToast('⚠️ تعديل القسم ما اكتملش — راجع تسجيل Firebase');
            return;
        }
        renderCustomStoreCategoriesList();
        if (typeof showFastSaveToast === 'function') showFastSaveToast(`✅ تم تعديل القسم إلى «${newName}» وتحديث منتجاته!`);
    };

    window.deleteCustomStoreCategory = async function (idx) {
        const name = window._adminCustomCategories[idx];
        if (!name || !confirm(`هل أنت متأكد من حذف القسم «${name}»؟`)) return;
        window._adminCustomCategories.splice(idx, 1);
        try {
            await persistCustomStoreCategories();
        } catch (err) {
            window._adminCustomCategories.splice(idx, 0, name);
            renderCustomStoreCategoriesList();
            if (typeof showFastSaveToast === 'function') showFastSaveToast('⚠️ حذف القسم ما اتحفظش — راجع تسجيل Firebase');
            return;
        }
        renderCustomStoreCategoriesList();
        if (typeof showFastSaveToast === 'function') showFastSaveToast(`🗑️ اتحذف القسم «${name}» من القائمة — منتجاته لسه موجودة وهتفضل ظاهرة بقسمها`);
    };

    // حقن زر "📂 إدارة الأقسام" + خانة "الحد الأدنى لقيمة الطلب في المتجر" ديناميكياً
    document.addEventListener('DOMContentLoaded', () => {
        const bvcBtn = Array.from(document.querySelectorAll('button')).find(b => (b.getAttribute('onclick') || '').includes('openBulkVisualCategorizer'));
        if (bvcBtn && !document.getElementById('btnOpenCategoriesManager')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'btnOpenCategoriesManager';
            btn.className = 'btn-primary-action';
            btn.style.cssText = 'background:linear-gradient(135deg,#0284c7,#0369a1);border-color:#075985;padding:8px 14px;font-weight:900;';
            btn.title = 'إضافة وتعديل وحذف أقسام وتصنيفات المتجر';
            btn.innerHTML = '<span>📂</span><span>إدارة الأقسام</span>';
            btn.onclick = () => window.openCategoriesManagerModal();
            bvcBtn.insertAdjacentElement('afterend', btn);
        }

        // حقن خانة "🚫 الحد الأدنى لقيمة الطلب في المتجر (ج.م)" داخل فورم الشحن
        const freeShipInp = document.getElementById('setFreeShippingThreshold');
        if (freeShipInp && freeShipInp.parentElement && !document.getElementById('setMinOrderAmount')) {
            const grp = document.createElement('div');
            grp.className = 'form-group';
            grp.style.cssText = 'background:#fff7ed;border:1.5px solid #fed7aa;border-radius:12px;padding:10px 12px;margin-top:8px;';
            grp.innerHTML = `
                <label style="font-size:0.84rem;font-weight:900;color:#9a3412;display:block;margin-bottom:4px;">🚫 الحد الأدنى لقيمة الطلب في المتجر (ج.م) — 0 يعني بدون حد أدنى:</label>
                <div style="display:flex;gap:8px;align-items:center;">
                    <input type="number" id="setMinOrderAmount" class="form-control" min="0" value="0" placeholder="مثلاً 1000" style="flex:1;font-weight:900;">
                    <button type="button" onclick="saveMinOrderAmountSetting()" class="btn-primary-action" style="background:#ea580c;border-color:#c2410c;font-weight:900;white-space:nowrap;">💾 حفظ الحد الأدنى</button>
                </div>
                <small style="color:#9a3412;font-size:0.75rem;display:block;margin-top:4px;">إذا كتبت 1000 مثلاً، لن يتمكن أي عميل من إتمام الطلب (أو الطلب عبر واتساب) بمبلغ أقل من 1000 ج.م.</small>`;
            freeShipInp.parentElement.insertAdjacentElement('afterend', grp);

            // تحميل القيمة المحفوظة من Firestore
            setTimeout(async () => {
                try {
                    const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
                    if (db) {
                        const doc = await db.collection('settings').doc('shipping').get();
                        if (doc.exists && doc.data().minOrderAmount !== undefined) {
                            const el = document.getElementById('setMinOrderAmount');
                            if (el) el.value = Number(doc.data().minOrderAmount) || 0;
                        }
                    }
                } catch (_) { }
            }, 1500);
        }
    });

    window.saveMinOrderAmountSetting = async function () {
        const val = Math.max(0, Number(document.getElementById('setMinOrderAmount')?.value || 0));
        const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
        if (!db) return alert('⚠️ جاري الاتصال بالسحابة');
        try {
            await db.collection('settings').doc('shipping').set({
                minOrderAmount: val,
                updatedAt: new Date().toISOString()
            }, { merge: true });
            if (typeof showFastSaveToast === 'function') {
                showFastSaveToast(val > 0 ? `🚫 تم تفعيل الحد الأدنى للطلب (${val} ج.م) في المتجر فوراً!` : '✅ تم إلغاء الحد الأدنى للطلب في المتجر!');
            }
        } catch (err) {
            alert('❌ خطأ في الحفظ: ' + err.message);
        }
    };

    // ⭐ ربط آراء العملاء (نص أو صورة) بمنتج محدد بالبحث (Task #7)
    function injectTestimonialProductLinker() {
        const testiNameInp = document.getElementById('inpTestiName');
        if (!testiNameInp || document.getElementById('inpTestiLinkedProduct')) return;

        const dl = document.createElement('datalist');
        dl.id = 'bayanTestiProductsDatalist';
        document.body.appendChild(dl);

        const refreshProductsDatalist = () => {
            const list = (typeof adminProductsList !== 'undefined' && Array.isArray(adminProductsList)) ? adminProductsList : [];
            dl.innerHTML = list.map(p => {
                const label = `${p.name || ''}${p.code ? ' [' + p.code + ']' : ''}`.trim();
                return `<option value="${esc(label)}" data-id="${esc(p.firestoreId || p.id)}">`;
            }).join('');
        };

        const wrap = document.createElement('div');
        wrap.className = 'form-group';
        wrap.style.cssText = 'margin-top:8px;background:#f0fdf4;border:1.5px solid #bbf7d0;border-radius:10px;padding:8px 10px;';
        wrap.innerHTML = `
            <label style="font-size:0.8rem;font-weight:900;color:#166534;display:block;margin-bottom:4px;">🔗 ربط الرأي بمنتج معين (اختياري — ابحث بالاسم أو الكود):</label>
            <input type="text" id="inpTestiLinkedProduct" list="bayanTestiProductsDatalist" class="form-control"
                placeholder="ابحث عن المنتج لربط التقييم به تلقائياً..." onfocus="window._refreshTestiProdList && window._refreshTestiProdList()">`;
        testiNameInp.parentElement.insertAdjacentElement('afterend', wrap);
        window._refreshTestiProdList = refreshProductsDatalist;
        setTimeout(refreshProductsDatalist, 2000);

        // ربط الحفظ التلقائي في reviews المنتج عند إضافة رأي نصي
        const origSaveText = window.saveAdminTextTestimonial;
        if (typeof origSaveText === 'function' && !origSaveText._bayanLinked) {
            window.saveAdminTextTestimonial = function (e) {
                const chosenLabel = (document.getElementById('inpTestiLinkedProduct')?.value || '').trim();
                const name = (document.getElementById('inpTestiName')?.value || '').trim();
                const text = (document.getElementById('inpTestiText')?.value || '').trim();
                const rating = Number(document.getElementById('inpTestiRating')?.value || 5);
                const list = (typeof adminProductsList !== 'undefined' && Array.isArray(adminProductsList)) ? adminProductsList : [];
                const matchedProd = chosenLabel ? list.find(p => `${p.name || ''}${p.code ? ' [' + p.code + ']' : ''}`.trim() === chosenLabel || String(p.name || '').trim() === chosenLabel) : null;

                origSaveText.call(this, e);

                if (matchedProd && name && text) {
                    const db = (typeof getBayanDb === 'function') ? getBayanDb() : null;
                    const arrUnion = (window.firebase && firebase.firestore && firebase.firestore.FieldValue) ? firebase.firestore.FieldValue.arrayUnion : null;
                    if (db && arrUnion) {
                        const pid = matchedProd.firestoreId || matchedProd.id;
                        db.collection('products').doc(pid).set({
                            reviews: arrUnion({
                                name,
                                rating,
                                comment: text,
                                date: new Date().toLocaleDateString('ar-EG')
                            }),
                            updatedAt: new Date().toISOString()
                        }, { merge: true }).then(() => {
                            if (window.BayanAdminVisibility) window.BayanAdminVisibility.bumpCatalogVersionInCloud(true);
                            const inp = document.getElementById('inpTestiLinkedProduct');
                            if (inp) inp.value = '';
                            if (typeof showFastSaveToast === 'function') showFastSaveToast(`⭐ تم ربط التقييم بالمنتج «${matchedProd.name}» بنجاح!`);
                        }).catch(console.warn);
                    }
                }
            };
            window.saveAdminTextTestimonial._bayanLinked = true;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        setTimeout(injectTestimonialProductLinker, 600);
    });
})();
