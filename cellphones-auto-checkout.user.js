// ==UserScript==
// @name         CellphoneS Auto Checkout Helper (Gò Vấp)
// @namespace    http://tampermonkey.net/
// @version      1.0
// @description  Tự động chọn giỏ hàng, áp mã tốt nhất, chọn cửa hàng Gò Vấp và ưu tiên MoMo trên CellphoneS
// @match        https://cellphones.com.vn/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // === CẤU HÌNH ƯU TIÊN ===
    const CONFIG = {
        province: 'Hồ Chí Minh',
        district: 'Quận Gò Vấp',
        storePriority: ['Quang Trung', 'Nguyễn Oanh', 'Lê Quang Định'],
        preferredPayment: 'MoMo',
        promoKeywords: ['ưu đãi', 'giảm thêm', 'giảm', 'tối đa'],
        stepDelayMs: 600,
    };

    const STATE_KEY = 'cps_auto_checkout_running';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Tìm phần tử đang hiển thị theo nội dung chữ
    function findVisibleByText(selector, textMatch, exact = false) {
        const els = Array.from(document.querySelectorAll(selector)).filter(
            (el) => el.offsetParent !== null
        );
        const keyword = textMatch.toLowerCase().trim();
        return els.find((el) => {
            const txt = (el.innerText || el.textContent || '').toLowerCase().trim();
            return exact ? txt === keyword : txt.includes(keyword);
        });
    }

    // Chờ một điều kiện xuất hiện trên DOM
    async function waitFor(fn, timeout = 8000, interval = 250) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            const res = fn();
            if (res) return res;
            await sleep(interval);
        }
        return null;
    }

    // Mô phỏng click an toàn cho Vue/React SPA
    function safeClick(el) {
        if (!el) return false;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        el.click();
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return true;
    }

    // Tách số tiền giảm lớn nhất từ text voucher (VD: "Giảm 50.000đ" -> 50000)
    function parseDiscountAmount(text) {
        const matches = text.match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:đ|vnd|k)/gi);
        if (!matches) return 0;
        let maxVal = 0;
        for (const m of matches) {
            const isK = /k$/i.test(m.trim());
            const num = parseInt(m.replace(/[^\d]/g, ''), 10) || 0;
            const val = isK ? num * 1000 : num;
            if (val > maxVal) maxVal = val;
        }
        return maxVal;
    }

    // Mở popup "Áp dụng mã giảm giá" và chọn mã giảm nhiều nhất (nếu có)
    async function applyBestVoucher() {
        console.log('[AutoCPS] Kiểm tra mã giảm giá...');
        // Tìm khối chứa chữ "Áp dụng mã giảm giá" rồi tìm nút "Chọn" bên trong
        const voucherRows = Array.from(document.querySelectorAll('div, section')).filter(
            (el) =>
                el.offsetParent !== null &&
                (el.innerText || '').includes('Áp dụng mã giảm giá') &&
                (el.innerText || '').length < 120
        );

        let chooseBtn = null;
        for (const row of voucherRows.reverse()) {
            chooseBtn = findVisibleByText('button, a, span, div', 'Chọn', true);
            const btnInRow = Array.from(row.querySelectorAll('button, a, span, div')).find(
                (el) => (el.innerText || '').trim() === 'Chọn'
            );
            if (btnInRow) {
                chooseBtn = btnInRow;
                break;
            }
        }

        if (!chooseBtn) {
            console.log('[AutoCPS] Không thấy nút Chọn mã giảm giá.');
            return;
        }

        safeClick(chooseBtn);
        await sleep(1000);

        // Tìm popup/modal mã giảm giá đang mở
        const modal = document.querySelector('[role="dialog"], .modal, .ant-modal, .cps-popup');
        if (!modal) {
            console.log('[AutoCPS] Không mở được popup voucher hoặc không có voucher.');
            return;
        }

        // Tìm các nút "Áp dụng" / "Chọn" đang khả dụng bên trong modal
        const applyBtns = Array.from(modal.querySelectorAll('button')).filter((btn) => {
            const txt = (btn.innerText || '').trim().toLowerCase();
            return !btn.disabled && (txt === 'áp dụng' || txt === 'chọn');
        });

        if (applyBtns.length > 0) {
            let bestBtn = applyBtns[0];
            let bestScore = -1;

            for (const btn of applyBtns) {
                const card = btn.closest('div[class*="voucher"], div[class*="coupon"], li, .item') || btn.parentElement;
                const score = parseDiscountAmount(card ? card.innerText : '');
                if (score > bestScore) {
                    bestScore = score;
                    bestBtn = btn;
                }
            }

            console.log(`[AutoCPS] Chọn voucher giảm cao nhất (~${bestScore.toLocaleString()}đ)`);
            safeClick(bestBtn);
            await sleep(700);
        } else {
            console.log('[AutoCPS] Không có voucher nào khả dụng.');
        }

        // Đóng modal nếu vẫn còn mở (nút Xác nhận / Xong / Đóng)
        const confirmBtn = Array.from(modal.querySelectorAll('button')).find((b) =>
            ['xác nhận', 'xong', 'đóng', 'áp dụng'].includes((b.innerText || '').trim().toLowerCase())
        );
        if (confirmBtn) safeClick(confirmBtn);
        else {
            const closeBtn = modal.querySelector('button[aria-label="Close"], .close, svg');
            if (closeBtn) safeClick(closeBtn);
        }
        await sleep(CONFIG.stepDelayMs);
    }

    // Chọn một mục trong dropdown (Tỉnh/Quận/Cửa hàng)
    async function selectDropdownByPlaceholderOrLabel(labelText, targetTexts) {
        const targets = Array.isArray(targetTexts) ? targetTexts : [targetTexts];

        // Tìm khối chứa label (Tỉnh/Thành phố, Quận/Huyện, Cửa hàng)
        const labels = Array.from(document.querySelectorAll('label, div, p, span')).filter(
            (el) => el.offsetParent !== null && (el.innerText || '').trim() === labelText
        );
        if (!labels.length) return false;

        const container = labels[0].parentElement;
        const trigger =
            container.querySelector('input, [role="combobox"], .ant-select-selector, button, div[class*="select"]') ||
            container.nextElementSibling;

        if (!trigger) return false;

        // Nếu đã chọn sẵn đúng giá trị đầu tiên thì bỏ qua
        const currentText = (container.innerText || trigger.value || '').toLowerCase();
        if (targets.length === 1 && currentText.includes(targets[0].toLowerCase())) {
            console.log(`[AutoCPS] "${labelText}" đã là "${targets[0]}".`);
            return true;
        }

        safeClick(trigger);
        await sleep(800);

        // Tìm danh sách option hiển thị theo thứ tự ưu tiên
        for (const target of targets) {
            const option = await waitFor(() => {
                const candidates = Array.from(
                    document.querySelectorAll('li, [role="option"], .dropdown-item, .ant-select-item-option, div[class*="item"]')
                ).filter((el) => el.offsetParent !== null && !container.contains(el));

                return candidates.find((el) =>
                    (el.innerText || '').toLowerCase().includes(target.toLowerCase())
                );
            }, 2000);

            if (option) {
                console.log(`[AutoCPS] Đã chọn "${labelText}": ${option.innerText.trim()}`);
                safeClick(option);
                await sleep(CONFIG.stepDelayMs);
                return true;
            }
        }

        console.log(`[AutoCPS] Không tìm thấy lựa chọn phù hợp cho "${labelText}".`);
        return false;
    }

    // BƯỚC 1: XỬ LÝ TRANG GIỎ HÀNG (/cart)
    async function handleCartPage() {
        console.log('[AutoCPS] Đang xử lý trang Giỏ hàng...');

        // 1. Tick chọn "Tất cả"
        const selectAllLabel = await waitFor(() => findVisibleByText('label, div, span', 'Tất cả'));
        if (selectAllLabel) {
            const checkbox =
                selectAllLabel.querySelector('input[type="checkbox"]') ||
                selectAllLabel.parentElement?.querySelector('input[type="checkbox"]');
            if (checkbox && !checkbox.checked) {
                safeClick(checkbox);
                await sleep(CONFIG.stepDelayMs);
            }
        }

        // 2. Kiểm tra và áp mã giảm giá tốt nhất
        await applyBestVoucher();

        // 3. Bấm nút "MUA NGAY" màu đỏ (nút chính ở cột phải)
        const buyBtn = await waitFor(() => {
            const btns = Array.from(document.querySelectorAll('button')).filter(
                (b) => b.offsetParent !== null && (b.innerText || '').toUpperCase().includes('MUA NGAY') && !b.disabled
            );
            // Ưu tiên nút có chữ "MUA NGAY (" ở cột Thông tin đơn hàng
            return btns.find((b) => (b.innerText || '').includes('(')) || btns[btns.length - 1];
        }, 5000);

        if (buyBtn) {
            console.log('[AutoCPS] Bấm MUA NGAY...');
            safeClick(buyBtn);
        } else {
            alert('Không tìm thấy nút MUA NGAY khả dụng. Vui lòng kiểm tra lại giỏ hàng.');
            sessionStorage.removeItem(STATE_KEY);
        }
    }

    // BƯỚC 2: XỬ LÝ TRANG PAYMENT-INFO (/cart/payment-info)
    async function handlePaymentInfoPage() {
        console.log('[AutoCPS] Đang xử lý trang Thông tin thanh toán...');
        await sleep(1000);

        // 1. Luôn chọn "Nhận tại cửa hàng"
        const pickupBtn = await waitFor(() => findVisibleByText('button, div, label', 'Nhận tại cửa hàng', true));
        if (pickupBtn) {
            safeClick(pickupBtn);
            await sleep(CONFIG.stepDelayMs);
        }

        // 2. Chọn Tỉnh/Thành phố -> Quận/Huyện -> Cửa hàng ưu tiên
        await selectDropdownByPlaceholderOrLabel('Tỉnh/Thành phố', CONFIG.province);
        await selectDropdownByPlaceholderOrLabel('Quận/Huyện', CONFIG.district);
        await sleep(500);
        await selectDropdownByPlaceholderOrLabel('Cửa hàng', CONFIG.storePriority);

        // 3. Kiểm tra lại mã giảm giá lần 2
        await applyBestVoucher();

        // 4. Chọn phương thức thanh toán: Ưu tiên MoMo nếu có ưu đãi, không thì chọn ưu đãi tiếp theo
        await selectBestPaymentMethod();

        // Kết thúc quy trình an toàn (dừng trước nút Đặt hàng/Thanh toán cuối)
        sessionStorage.removeItem(STATE_KEY);
        console.log('[AutoCPS] Hoàn tất điền tự động! Vui lòng kiểm tra lại và tự bấm Thanh toán.');
    }

    async function selectBestPaymentMethod() {
        // Mở rộng "Xem thêm" nếu có để quét hết các phương thức
        const seeMore = findVisibleByText('button, a, div, span', 'Xem thêm', true);
        if (seeMore) {
            safeClick(seeMore);
            await sleep(500);
        }

        // Tìm tất cả các lựa chọn thanh toán (thường đi kèm radio button)
        const radios = Array.from(document.querySelectorAll('input[type="radio"], [role="radio"]')).filter(
            (r) => r.offsetParent !== null
        );

        const methods = radios.map((radio) => {
            const container = radio.closest('label, div[class*="payment"], div[class*="method"], li') || radio.parentElement;
            const text = (container?.innerText || '').trim();
            const lower = text.toLowerCase();
            const hasPromo = CONFIG.promoKeywords.some((kw) => lower.includes(kw));
            const isMomo = lower.includes(CONFIG.preferredPayment.toLowerCase());
            return { radio, container, text, hasPromo, isMomo };
        });

        // Ưu tiên 1: MoMo có ưu đãi
        let chosen = methods.find((m) => m.isMomo && m.hasPromo);

        // Ưu tiên 2: Phương thức khác có ưu đãi
        if (!chosen) {
            chosen = methods.find((m) => m.hasPromo);
        }

        // Fallback: MoMo (dù không ghi ưu đãi)
        if (!chosen) {
            chosen = methods.find((m) => m.isMomo);
        }

        if (chosen) {
            console.log(`[AutoCPS] Chọn phương thức thanh toán: ${chosen.text.split('\n')[0]}`);
            safeClick(chosen.container || chosen.radio);
        } else {
            console.log('[AutoCPS] Không tìm thấy phương thức thanh toán có ưu đãi.');
        }
    }

    // Điều hướng theo trang hiện tại
    async function runAutomation() {
        const path = window.location.pathname;
        if (path.includes('/cart/payment-info')) {
            await handlePaymentInfoPage();
        } else if (path.includes('/cart')) {
            await handleCartPage();
        } else {
            // Đang ở trang sản phẩm/trang chủ -> bấm vào nút Giỏ hàng
            const cartLink = findVisibleByText('a, button, div', 'Giỏ hàng');
            if (cartLink) safeClick(cartLink);
            else window.location.href = 'https://cellphones.com.vn/cart';
        }
    }

    // Tạo nút nổi kích hoạt thủ công ở góc dưới phải
    function injectTriggerButton() {
        if (document.getElementById('cps-auto-btn')) return;
        const btn = document.createElement('button');
        btn.id = 'cps-auto-btn';
        btn.innerText = '⚡ Auto Thanh Toán';
        Object.assign(btn.style, {
            position: 'fixed',
            bottom: '20px',
            right: '20px',
            zIndex: '999999',
            padding: '10px 16px',
            backgroundColor: '#d70018',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            fontWeight: 'bold',
            cursor: 'pointer',
            boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
        });

        btn.addEventListener('click', () => {
            sessionStorage.setItem(STATE_KEY, '1');
            runAutomation();
        });

        document.body.appendChild(btn);
    }

    // Theo dõi chuyển trang trong SPA (Vue/Nuxt không reload trang khi chuyển từ /cart sang /payment-info)
    let lastPath = window.location.pathname;
    setInterval(() => {
        injectTriggerButton();
        if (window.location.pathname !== lastPath) {
            lastPath = window.location.pathname;
            if (sessionStorage.getItem(STATE_KEY) === '1') {
                setTimeout(runAutomation, 1000);
            }
        }
    }, 600);

    // Tự chạy tiếp nếu trang vừa reload khi đang ở trạng thái chạy
    window.addEventListener('load', () => {
        injectTriggerButton();
        if (sessionStorage.getItem(STATE_KEY) === '1') {
            setTimeout(runAutomation, 1200);
        }
    });
})();