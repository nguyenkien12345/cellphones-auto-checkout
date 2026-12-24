// ==UserScript==
// @name         CellphoneS Auto Checkout Helper (Gò Vấp)
// @namespace    https://cellphones.com.vn/
// @version      2.1.0
// @description  Tự tick sản phẩm trong giỏ, áp mã giảm tốt nhất, chọn Nhận tại cửa hàng (Gò Vấp) và phương thức thanh toán có ưu đãi. KHÔNG BAO GIỜ tự bấm nút thanh toán cuối cùng.
// @match        https://cellphones.com.vn/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

/* 
    === Đây là khối Metadata Block bắt buộc để Tampermonkey đọc và hiểu ===
    - @name, @namespace, @version: Tên & định danh script
    - @match: Chạy trên web nào (thiếu dòng này là script không bao giờ tự chạy)
    - @run-at document-idle: Đợi trang tải xong mới chạy
    - @noframes: Chống chạy nhầm trong iframe (tránh chạy lặp trong khung chat/quảng cáo nhúng)
    - @grant none: Quyền truy cập (chạy nhẹ trực tiếp trên trang, không cần sandbox GM_*)

    === 1 số trường hữu ích khác ===
    - @icon https://cellphones.com.vn/favicon.ico => Gắn icon cho script hiển thị đẹp và dễ nhìn trong dashboard Tampermonkey
    - @exclude https://cellphones.com.vn/smember* => Loại trừ những URL cụ thể không muốn script chạy (VD bỏ qua trang login hoặc trang thanh toán thành công)
    
    + @updateURL & @downloadURL: Cực kỳ tiện nếu bạn đẩy file lên Github — chỉ cần tăng @version (VD 2.0.0 → 2.0.1) là Tampermonkey tự động kiểm tra và cập nhật script mà khỏi copy-paste tay lại
    - @updateURL https://raw.githubusercontent.com/<user>/<repo>/master/cellphones-auto-checkout.user.js
    - @downloadURL https://raw.githubusercontent.com/<user>/<repo>/master/cellphones-auto-checkout.user.js
    - @author: Ghi tên tác giả (gọn gàng khi quản lý nhiều script hoặc chia sẻ)
    - @homepageURL: Gắn link repo GitHub để bấm mở nhanh từ danh sách script trong Tampermonkey
*/

(function () {
    'use strict';

    // - Tránh chạy 2 lần khi cài trùng script / Tampermonkey inject lại
    // - Khi reload trang (F5) hoặc mở tab mới, window được tạo mới nên cờ tự reset và script chạy lại bình thường
    if (window.__CPS_AUTO_CHECKOUT__) return;
    window.__CPS_AUTO_CHECKOUT__ = true;

    /* ============================================================
     * CẤU HÌNH
     * ============================================================ */
    const CONFIG = Object.freeze({
        // === Cấu hình địa điểm nhận hàng ===
        province: ['Hồ Chí Minh', 'TP HCM', 'HCM'],
        district: ['Quận Gò Vấp', 'Gò Vấp'],
        // - storePriority: Thứ tự ưu tiên chọn chi nhánh
        storePriority: ['Quang Trung', 'Nguyễn Oanh', 'Lê Quang Định'],
        // - allowAnyStoreFallback: Nếu cả 3 chi nhánh trên đều hết hàng, false = để trống cho bạn tự chọn; true = chọn tạm chi nhánh đầu tiên còn hàng
        allowAnyStoreFallback: false,

        // === Cấu hình giao hàng tận nơi (khi đơn >= 300k được miễn phí vận chuyển) ===
        freeShipThreshold: 300_000,
        ward: ['Phường 8', 'P. 8', 'P.8'],
        streetAddress: '998/68/5 Quang Trung',
        deliveryNote: 'Vui lòng gọi điện xác nhận có nhà không rồi mới giao',

        // === Cấu hình phương thức thanh toán ===
        // - preferredPayment: Regex nhận diện ví ưu tiên (VD: /momo/) khi nó có ưu đãi
        preferredPayment: /momo/,
        // - fallbackToPreferredPayment: Nếu không có phương thức nào ưu đãi, false = để bạn tự chọn; true = vẫn tự chọn MoMo
        fallbackToPreferredPayment: false,

        // === Cấu hình thời gian chờ & an toàn ===
        // - stepDelayMs: Nghỉ ngắn sau mỗi thao tác để giao diện Vue/Nuxt/Next kịp cập nhật
        stepDelayMs: 500,
        // - waitTimeoutMs: Thời gian chờ tối đa cho các phần tử DOM/popup xuất hiện
        waitTimeoutMs: 8000,
        // - navigationTimeoutMs: Thời gian chờ tối đa sau khi bấm MUA NGAY để chuyển từ /cart sang /cart/payment-info
        navigationTimeoutMs: 12000,
        // - stateTtlMs: Hạn sử dụng của trạng thái đang chạy trong sessionStorage — quá 3 phút không hoạt động thì tự huỷ để lần sau quay lại trang không bất ngờ tự chạy tiếp
        stateTtlMs: 3 * 60 * 1000,
        // - maxVisitsPerRoute (2): Tối đa 2 lần vào cùng 1 route trong 1 phiên chạy - chặn vòng lặp vô hạn nếu web tự redirect qua lại giữa /cart và /cart/payment-info 
        maxVisitsPerRoute: 2,
        // - highValueThreshold: Ngưỡng tổng tiền (VNĐ) để bật window.alert cảnh báo đơn giá trị cao
        highValueThreshold: 10_000_000,
        // - doneSound: true = phát tiếng "ting ting" khi chạy xong ở trang thanh toán; false = tắt tiếng
        doneSound: true,
        // - debug: false = ẩn log.debug cho gọn Console; bật true khi cần soi lỗi chi tiết
        debug: false,
    });

    const PREFIX = '[AutoCPS]';
    const STATE_KEY = 'cps_auto_checkout_v2';

    // Nút cuối cùng ở trang payment-info: tuyệt đối không được click.
    const FORBIDDEN_FINAL_RE =
        /^(thanh toán|thanh toán ngay|đặt hàng|đặt hàng ngay|tiếp tục|xác nhận|xác nhận đặt hàng|hoàn tất|hoàn tất đặt hàng)(\s*\(\d+\))?$/;

    const log = {
        info: (...a) => console.info(PREFIX, ...a),
        warn: (...a) => console.warn(PREFIX, ...a),
        error: (...a) => console.error(PREFIX, ...a),
        debug: (...a) => CONFIG.debug && console.debug(PREFIX, ...a),
    };

    // - Cả AbortError và StopError là custom error kế thừa Error chuẩn (gọi super(...) để có sẵn message + stack trace, gán this.name để dễ đọc khi debug),
    // dùng để tách rạch ròi 3 tình huống trong catch (e) của run() bằng instanceof
    class AbortError extends Error {
        // VD: Người dùng chủ động bấm ⏹ Dừng → hiện ⏹ Đã dừng. (không phải lỗi, không in console.error)
        constructor() {
            super('Đã dừng bởi người dùng');
            this.name = 'AbortError';
        }
    }

    // - Lỗi "có chủ đích": dừng quy trình và báo cho người dùng, không phải bug
    class StopError extends Error {
        // VD: Dừng có chủ đích vì điều kiện nghiệp vụ (giỏ hàng trống, chưa đăng nhập, vòng lặp chuyển trang...) → log.warn + hiện ⚠️ ... màu vàng, không báo như bug
        constructor(msg) {
            super(msg);
            this.name = 'StopError';
        }
    }

    /* ============================================================
     * TIỆN ÍCH CHUỖI / TIỀN
     * ============================================================ */
    // === Chuẩn hoá chuỗi về chữ thường, gộp khoảng trắng và đồng bộ bảng mã tiếng Việt để so khớp không bị trượt ===
    // VD 1: "  Nhận   tại\n\t cửa hàng  " => nhận tại cửa hàng
    // VD 2: "Giảm\u00a0500.000đ" (copy từ HTML có &nbsp;) hoặc "Ho\u0302\u0300 Chi\u0301 Minh" (chữ ghép dấu rời) => "giảm 500.000đ" / "hồ chí minh"
    const norm = (s) =>
        String(s ?? '')
            // + normalize('NFC'): Đồng bộ cách mã hoá dấu tiếng Việt. Trong Unicode, cùng chữ "ế" có thể tồn tại 2 kiểu:
            // - NFC (dựng sẵn): 1 ký tự duy nhất ế (\u1ebf)
            // - NFD (tách dấu): chữ e + mũ ^ + dấu sắc ´ ghép lại (e\u0302\u0301)
            .normalize('NFC')
            // + \u00a0 là non-breaking space (&nbsp; trong HTML) — web bán hàng rất hay dùng để giữ chữ không bị rớt dòng (ví dụ 500.000&nbsp;đ hoặc Tỉnh/Thành&nbsp;phố)
            .replace(/\u00a0/g, ' ')
            // + replace(/\s+/g, ' '): Gộp mọi khoảng trắng liên tiếp thành 1 dấu cách
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();

    // === Chuẩn hoá và bỏ toàn bộ dấu tiếng Việt (kể cả đ -> d) để so khớp tên địa điểm không phân biệt có dấu/không dấu ===
    // VD: "Quận Gò Vấp" -> "quan go vap", "Lê Quang Định" -> "le quang dinh"
    const fold = (s) =>
        norm(s)
            // + Tách chữ cái và dấu thanh, mũ, móc, trăng ra riêng (vd "ấ" → "a" + ^ + ´)
            .normalize('NFD')
            // + Xoá toàn bộ các ký tự dấu vừa tách ra (chỉ còn lại chữ cái gốc)
            .replace(/[\u0300-\u036f]/g, '')
            // + Đổi riêng chữ "đ" thành "d" (vì trong Unicode "đ" là ký tự độc lập, không tách được bằng NFD)
            .replace(/đ/g, 'd');

    // === Kiểm tra chuỗi value có chứa bất kỳ từ khoá nào trong targets không (không phân biệt hoa thường/dấu) ===
    // VD: matchesAny("TP. Hồ Chí Minh", ["HCM", "Hồ Chí Minh"]) -> true; matchesAny("Hà Nội", ["HCM", "Gò Vấp"]) -> false
    const matchesAny = (value, targets) => {
        const v = fold(value);
        return targets.some((t) => v.includes(fold(t)));
    };

    // === Thêm dấu \ trước các ký tự đặc biệt của RegExp để ghép chuỗi vào new RegExp(...) an toàn như chữ thường ===
    // VD 1: escapeRe("Tỉnh/TP (HCM)") -> "Tỉnh/TP \\(HCM\\)"
    // VD 2: escapeRe("100.000đ") -> "100\\.000đ"
    // - $& đại diện cho chính ký tự vừa khớp, nên '\\$&' sẽ chèn thêm \ ngay trước các ký tự như ., *, +, ?, (, )... tránh bị RegExp hiểu nhầm là cú pháp
    // - Lý do trong code phải viết '\\$&' (2 dấu \) là vì trong chuỗi JavaScript, dấu \ là ký tự escape, nên muốn tạo ra 1 dấu \ thật thì phải viết \\
    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // === Mẫu regex bắt số tiền tiếng Việt gồm 2 nhóm: [1] phần số (có phân cách hàng nghìn hoặc thập phân) và [2] đơn vị tiền ===
    // VD: "500.000đ" -> ["500.000", "đ"], "1,5 triệu" -> ["1,5", "triệu"], "200k" -> ["200", "k"]
    // - String.raw...`` → giữ nguyên dấu \ trong chuỗi để không phải viết \\d, \\s hai lần
    // - Nhóm 1 (\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?) → bắt số dạng có dấu chấm/phẩy hàng nghìn (1.500.000, 500,000) hoặc số thường/thập phân (1,5, 200)
    // - \s* → cho phép có hoặc không có khoảng trắng giữa số và đơn vị (500k hay 500 k đều khớp)
    // - Nhóm 2 (triệu|tr\b|k\b|nghìn|ngàn|đ|₫|vnđ|vnd) → bắt đơn vị tiền; \b sau tr và k giúp không bắt nhầm chữ cái đầu của từ khác. \b chỉ coi chữ cái không dấu (a–z, 0–9, _) là "chữ". (VD "10 trang" hay "10 km")
    const MONEY_SRC = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(triệu|tr\b|k\b|nghìn|ngàn|đ|₫|vnđ|vnd)`;

    // === Quy đổi cặp (chuỗi số, đơn vị tiền) sang giá trị số nguyên tính theo đồng (VNĐ) ===
    // VD 1: moneyToNumber("1,5", "triệu") -> 1500000;
    // VD 2: moneyToNumber("200", "k") -> 200000;
    // VD 3: moneyToNumber("500.000", "đ") -> 500000;
    function moneyToNumber(numStr, unit) {
        const u = norm(unit);
        // + Với triệu/tr hoặc k/nghìn/ngàn, đổi dấu , sang . rồi parseFloat nhân 1e6 hoặc 1e3;
        // - VD: "1,5 triệu" → đổi thành "1.5" → parseFloat("1.5") * 1e6 = 1500000. Nếu dùng parseInt("1.5") thì bị chặt mất .5, chỉ còn 1 → sai thành 1000000
        if (u === 'triệu' || u === 'tr') return parseFloat(numStr.replace(',', '.')) * 1e6;

        if (u === 'k' || u === 'nghìn' || u === 'ngàn') return parseFloat(numStr.replace(',', '.')) * 1e3;

        // + Còn đơn vị đ/vnđ thì xoá sạch dấu phân cách hàng nghìn (. / ,) rồi parseInt
        return parseInt(numStr.replace(/[.,]/g, ''), 10);
    }

    // === Tìm tất cả các mốc tiền xuất hiện trong chuỗi, trả về mảng { index, value } (vị trí và số tiền quy đổi ra VNĐ) ===
    // VD: moneyMatches("Giảm 100k đơn từ 2 triệu") -> [{ index: 5, value: 100000 }, { index: 17, value: 2000000 }]
    function moneyMatches(text) {
        // + Phải dùng matchAll(new RegExp(MONEY_SRC, 'giu')) thay vì matchAll(MONEY_SRC) vì lý do như sau:
        // + Thiếu cờ i và u: MONEY_SRC là một chuỗi (String), không phải RegExp. Nếu viết matchAll(MONEY_SRC), JavaScript sẽ tự ngầm tạo new RegExp(MONEY_SRC, 'g') — tức là chỉ có cờ g, mất đi:
        // - u (unicode): giúp engine regex xử lý chuẩn các ký tự Unicode/tiếng Việt như triệu, đ, ₫
        // - i (ignoreCase): không phân biệt hoa/thường (dù norm(text) đã lowercase sẵn, vẫn giữ cho an toàn khi tái sử dụng)
        return [...norm(text).matchAll(new RegExp(MONEY_SRC, 'giu'))]
            .map((m) => ({ index: m.index, value: moneyToNumber(m[1], m[2]) }))
            .filter((m) => Number.isFinite(m.value));
    }

    // === Lấy giá trị của mốc tiền đầu tiên tìm thấy trong chuỗi, hoặc trả về null nếu không có ===
    // VD 1: firstMoney("Tổng tiền: 15.990.000đ") -> 15990000;
    const firstMoney = (text) => moneyMatches(text)[0]?.value ?? null;

    // === Tìm vị trí xuất hiện cuối cùng (gần cuối chuỗi nhất) trong danh sách từ khoá words, trả về -1 nếu không khớp từ nào ===
    // VD 1: lastIndexOfAny("giảm 10% tối đa ", ["tối đa", "đơn từ"]) -> 9;
    // - Dùng để xác định từ khoá nào đứng gần nhất ngay trước một mốc tiền (số index càng lớn thì càng gần số tiền đó), giúp phân biệt số tiền thuộc về "giảm", "tối đa" hay "đơn từ"
    // + Tại sao phải có dấu ... (spread)? Vì Math.max chỉ nhận các số rời nhau, không nhận mảng
    const lastIndexOfAny = (s, words) => Math.max(...words.map((w) => s.lastIndexOf(w)));

    /**
     * Ước lượng số tiền được giảm từ mô tả voucher/ưu đãi.
     * Phân biệt: số tiền giảm trực tiếp, mức "tối đa", và điều kiện "đơn tối thiểu"
     * (bản cũ lấy số lớn nhất => chọn nhầm voucher có "Đơn từ 5.000.000đ").
     */
    function estimateDiscount(rawText, orderTotal = 0) {
        const text = norm(rawText);

        // - Giai đoạn 1: Phân loại các mốc tiền trong câu (direct, cap, minOrder)
        // - Một câu voucher thường có nhiều con số khác nhau (VD "Giảm 100k cho đơn từ 5.000.000đ")
        let direct = 0;
        let cap = 0;
        let minOrder = 0;

        for (const m of moneyMatches(text)) {
            // - Cắt ra 30 ký tự đứng ngay trước mốc tiền m rồi bỏ dấu bằng fold() để bắt được cả lỗi gõ dấu của web (vd CellphoneS ghi nhầm "đơn tối thiếu" thay vì "đơn tối thiểu"!)
            const before = fold(text.slice(Math.max(0, m.index - 30), m.index));

            // - Vị trí gần nhất của nhóm điều kiện đơn tối thiểu
            const iMin = lastIndexOfAny(before, ['toi thieu', 'don tu', 'don hang tu', 'don tren', 'ap dung cho don']);

            // - Vị trí gần nhất của mức trần
            const iCap = lastIndexOfAny(before, ['toi da']);

            // - Vị trí gần nhất của giảm trực tiếp
            const iDirect = lastIndexOfAny(before, ['giam', 'hoan', 'tri gia', 'tang']);

            // - Vị trí lớn nhất = từ khoá gần số tiền m nhất
            const top = Math.max(iMin, iCap, iDirect);

            if (top === -1 || top === iDirect) {
                // - Giảm thẳng tiền mặt; hoặc không có từ khoá nào đứng trước thì mặc định coi là giảm trực tiếp
                // VD: "Giảm 500.000đ. Tặng thêm mã ship 30.000đ"

                // Vòng lặp	    Đang đọc chữ	direct(trước khi tính)	m.value	    Math.max(direct, m.value)	direct(sau khi tính)
                // Vòng 1	    "500.000đ"	    0	                    500000	    Math.max(0, 500000)	        500000
                // Vòng 2	    "30.000đ"	    500000	                30000	    Math.max(500000, 30000)	    500000(giữ nguyên!)
                direct = Math.max(direct, m.value);
            }
            else if (top === iCap) {
                // - Mức giảm tối đa
                // VD: "Giảm tối đa 500k (tối đa 200k với phụ kiện)"

                // Vòng lặp	    Đang đọc chữ	cap (trước khi tính)	m.value	    Math.max(cap, m.value)	    cap (sau khi tính)
                // Vòng 1	    "500k"	        0	                    500000	    Math.max(0, 500000)	        500000
                // Vòng 2	    "200k"	        500000	                200000	    Math.max(500000, 200000)	500000 (giữ nguyên!)
                cap = Math.max(cap, m.value);
            }
            else {
                // - Đơn tối thiểu
                // VD: "Áp dụng cho đơn từ 5.000.000đ (phụ kiện tối thiểu 500.000đ)"

                // Vòng lặp	    Đang đọc chữ	minOrder (trước khi tính)	m.value	    Math.max(minOrder, m.value)	    minOrder (sau khi tính)
                // Vòng 1	    "5.000.000đ"	0	                        5000000	    Math.max(0, 5000000)	        5000000
                // Vòng 2	    "500.000đ"	    5000000	                    500000	    Math.max(5000000, 500000)	    5000000 (giữ nguyên!)
                minOrder = Math.max(minOrder, m.value);
            }
        }

        // - Quét mọi con số có % (VD 10%, 5,5%), đổi , → . rồi lấy số % lớn nhất
        // - Có sẵn số 0 đứng đầu trong Math.max(0, ...) để nếu câu không có % nào thì trả về 0 (tránh Math.max() rỗng ra -Infinity)
        // VD: text = "giảm 5,5% hoặc 10%"
        // B1: [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)]: Tìm tất cả cụm số có dấu % (cả số nguyên lẫn thập phân) rồi đổi sang mảng => Ra 2 kết quả: m[1] = "5,5" và m[1] = "10"
        // B2: map((m) => parseFloat(m[1].replace(',', '.'))): Đổi từng chuỗi sang số thực ("5,5" → "5.5" → 5.5; "10" → 10) => Ra mảng: [5.5, 10]
        // B3: Math.max(0, ...[5.5, 10]) => Lấy số % lớn nhất = 10

        // => Kết luận: Lấy ra con số % lớn nhất xuất hiện trong text; nếu không có % nào thì trả về 0
        const pct = Math.max(0, ...[...text.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => parseFloat(m[1].replace(',', '.'))));

        let percentValue = 0;

        // - Tính số tiền thực tế được giảm từ phần trăm (pct) và chặn trần bởi cap ("tối đa")
        // VD: Giả sử voucher ghi "Giảm 10% tối đa 500k" (pct = 10, cap = 500000):
        if (pct > 0) {
            // VD 1: Đơn hàng 3.000.000đ (orderTotal = 3000000):
            // - percentValue = (3.000.000 * 10) / 100 = 300.000
            // - Math.min(300.000, 500.000) = 300.000đ (chưa chạm trần 500k)

            // VD 2: Đơn hàng 10.000.000đ (orderTotal = 10000000):
            // - percentValue = (10.000.000 * 10) / 100 = 1.000.000
            // - Math.min(1.000.000, 500.000) = 500.000đ (10% là 1 triệu nhưng voucher chỉ cho tối đa 500k, nên Math.min kéo xuống đúng 500k)

            // VD 3: Không đọc được tổng đơn (orderTotal = 0):
            // - Không biết tổng đơn để nhân %, nên lấy tạm mức trần cap = 500.000đ để ước lượng
            percentValue = orderTotal > 0 ? (orderTotal * pct) / 100 : cap;
            if (cap > 0) {
                percentValue = Math.min(percentValue, cap);
            }
        }

        return {
            // - value: số tiền ước lượng thực tế được giảm (VNĐ)
            // - Lấy mức giảm lớn hơn giữa giảm tiền mặt (direct) và giảm theo % (percentValue), làm tròn số nguyên
            value: Math.round(Math.max(direct, percentValue)),
            // - eligible: đơn hàng hiện tại có đủ điều kiện đơn tối thiểu không (true/false)
            // - Chỉ trả về false khi có minOrder, đọc được orderTotal, và orderTotal < minOrder. (Nếu không đọc được orderTotal, vẫn giữ true để không loại oan voucher.)
            eligible: !(minOrder && orderTotal && orderTotal < minOrder),
            minOrder,
            cap,
            pct,
        };
    }

    // === Định dạng số tiền sang chuỗi VNĐ dễ đọc có dấu chấm phân cách hàng nghìn (VD: 500000 -> 500.000đ) ===
    // - Math.round(n) → làm tròn thành số nguyên (tránh dính số lẻ thập phân khi tính giảm theo %, VD: 199999.999 → 200000)
    // - toLocaleString('vi-VN') → thêm dấu chấm phân cách hàng nghìn theo chuẩn Việt Nam (VD: 200000 → 200.000)
    const fmt = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;

    /* ============================================================
     * TIỆN ÍCH DOM
     * ============================================================ */
    // === Kiểm tra phần tử có đang thực sự hiển thị trên màn hình không (tránh click nhầm nút bị ẩn bằng CSS hoặc đã bị xoá khỏi DOM) ===
    const isVisible = (el) => {
        // - !el.isConnected: Phần tử đã bị gỡ khỏi trang (DOM)
        // - !el.getClientRects().length: Phần tử không chiếm bất kỳ vùng vẽ nào trên màn hình (VD chính nó hoặc thẻ cha bị display: none)
        if (!el || !el.isConnected || !el.getClientRects().length) return false;
        const st = getComputedStyle(el);
        // - Kiểm tra lại CSS thực tế để loại trường hợp phần tử vẫn chiếm chỗ nhưng bị ẩn bằng visibility: hidden hoặc display: none
        return st.visibility !== 'hidden' && st.display !== 'none';
    };

    // === Lấy chuỗi class của phần tử một cách an toàn (luôn trả về string, tránh lỗi với phần tử null hoặc SVG) ===
    // - Dùng el.getAttribute('class') thay vì el.className vì với thẻ <svg>, el.className là object (SVGAnimatedString) chứ không phải chuỗi, dễ gây lỗi khi test regex
    const classOf = (el) => (el && el.getAttribute && el.getAttribute('class')) || '';

    // === Kiểm tra phần tử có đang bị vô hiệu hoá (disabled) không qua thuộc tính HTML, ARIA hoặc tên class ===
    // - /(^|[\s_-])(is-)?disabled($|[\s_-])/ → bắt các class dạng disabled, is-disabled, btn-disabled, item_disabled (không phân biệt hoa thường), đồng thời tránh khớp nhầm từ ghép khác (như undisabled)
    const isDisabledEl = (el) =>
        !!el &&
        (el.disabled === true ||
            el.getAttribute('aria-disabled') === 'true' ||
            /(^|[\s_-])(is-)?disabled($|[\s_-])/i.test(classOf(el)));

    // === Kiểm tra phần tử el (hoặc 2 cấp thẻ cha gần nhất của nó) có đang ở trạng thái được chọn/active không qua aria hoặc tên class ===
    const isActiveLike = (el) => {
        // - Leo lên tối đa 3 cấp: Kiểm tra chính el (i = 0), cha (i = 1), và ông (i = 2) — vì nhiều giao diện gắn class active/selected ở thẻ bọc ngoài chứ không gắn trực tiếp lên thẻ chữ/nút bên trong
        for (let n = el, i = 0; n && i < 3; n = n.parentElement, i++) {
            if (['aria-selected', 'aria-pressed', 'aria-checked'].some((a) => n.getAttribute?.(a) === 'true')) return true;
            // - Có khớp các class kiểu active, is-active, tab-selected, item_checked (không phân biệt hoa thường, tránh khớp nhầm từ ghép như inactive) không
            if (/(^|[\s_-])(is-)?(active|selected|checked)($|[\s_-])/i.test(classOf(n))) return true;
        }
        return false;
    };

    const CHECKBOX_SEL = 'input[type="checkbox"], [role="checkbox"]';
    const RADIO_SEL = 'input[type="radio"], [role="radio"]';

    // === Kiểm tra checkbox/radio (cả thẻ <input> chuẩn lẫn custom dùng role/ARIA) có đang được tick chọn không ===
    const isChecked = (ctrl) =>
        ctrl.tagName === 'INPUT' ? ctrl.checked : ctrl.getAttribute('aria-checked') === 'true';

    // === Biến từ khoá `q` (chuỗi hoặc RegExp) thành hàm kiểm tra khớp text `(t) => boolean`; `exact = true` yêu cầu khớp chính xác toàn chuỗi ===
    const toMatcher = (q, exact) => {
        if (q instanceof RegExp) return (t) => q.test(t);

        const k = norm(q);
        return exact ? (t) => t === k : (t) => t.includes(k);
    };

    /**
     * Tìm các phần tử sâu nhất có text khớp. Bản cũ trả về phần tử đầu tiên
     * (thường là div bọc cả trang) => querySelector bên trong lấy nhầm checkbox/nút.
     * - q: chuỗi hoặc RegExp cần tìm
     * - root = document.body: vùng DOM cần quét (VD truyền modal để chỉ tìm trong popup)
     * - selector = '*': giới hạn loại thẻ cần quét (mặc định quét mọi thẻ)
     * - exact = false: true = khớp đúng toàn bộ chữ, false = chỉ cần chứa chữ
     * - visible = true: chỉ lấy phần tử đang hiển thị trên màn hình
     * - maxLen = 200: giới hạn độ dài text tối đa để tránh quét các khung chứa nội dung quá lớn
     */
    function findAllByText(q, { root = document.body, selector = '*', exact = false, visible = true, maxLen = 200 } = {}) {
        if (!root) return [];

        // - toMatcher: luôn trả về hàm (không bao giờ trả true/false), lưu vào biến match
        // VD: const match = toMatcher("momo", false);
        // - Lúc này match thực chất chính là:
        // function match(t) {
        //     return t.includes("momo");
        // }
        const match = toMatcher(q, exact);

        const out = [];

        for (const el of root.querySelectorAll(selector)) {
            // - Bỏ qua thẻ <script>, <style> và giao diện nổi của chính script
            if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || ui.contains(el)) continue;

            const raw = el.textContent || '';

            // - Nếu text gốc dài quá 600 ký tự (như <div> bọc cả trang) thì bỏ qua luôn, đỡ tốn công chạy normalize/replace. Nhân 3 để trừ hao trường hợp text thật ngắn nhưng có nhiều khoảng trắng/xuống dòng thụt lề HTML
            // - Vì raw là text chưa dọn khoảng trắng/xuống dòng từ HTML. Nếu so ngay raw.length > 200 thì đoạn text hợp lệ đó sẽ bị loại oan trước khi kịp gọi norm()
            // - VD: một đoạn text sạch chỉ dài 180 ký tự (hợp lệ vì <= 200), nhưng vì HTML thụt lề nhiều tab, dấu cách, \n nên raw.length lên tới 300 ký tự
            if (raw.length > maxLen * 3) continue;

            const t = norm(raw);

            if (!t || t.length > maxLen || !match(t)) continue;

            // - Giả sử trang web có đoạn HTML này và bạn đang tìm chữ "áp dụng" (match = (t) => t.includes("áp dụng")):
            //<div class="box">             <!-- (1) -->
            //  <button class="btn">        <!-- (2) -->
            //    <span>Áp dụng</span>      <!-- (3) -->
            //  </button>
            //</div>

            // - Vòng lặp querySelectorAll('*') sẽ lần lượt đi qua cả 3 thẻ (vì cả 3 thẻ đều có textContent là "Áp dụng")
            // 1) Khi el là <div class="box">:
            // - el.children = [<button>]
            // - Kiểm tra con: <button> có text "áp dụng" → khớp match → .some(...) ra true → continue (Bỏ <div>)

            // 2) Khi el là <button class="btn">:
            // - el.children = [<span>]
            // - Kiểm tra con: <span> có text "áp dụng" → khớp match → .some(...) ra true → continue (Bỏ <button>)

            // 3) Khi el là <span>Áp dụng</span>:
            // - el.children = [] (không có thẻ con nào nữa)
            // - [].some(...) ra false → không bị continue → lấy <span> cho vào out!

            // => Kết quả: Thay vì trả về cả 3 thẻ [<div>, <button>, <span>], hàm chỉ trả về đúng 1 thẻ sâu nhất [<span>Áp dụng</span>]
            if ([...el.children].some((c) => match(norm(c.textContent)))) continue;

            if (visible && !isVisible(el)) continue;

            out.push(el);
        }
        return out;
    }

    // === Lấy phần tử đầu tiên khớp chữ/regex q ===
    const findByText = (q, opts) => findAllByText(q, opts)[0] || null;

    // === Leo ngược từ chính el lên tối đa maxDepth cấp thẻ cha, trả về thẻ đầu tiên thoả điều kiện pred(node) ===
    // - Giống el.closest(selector) của trình duyệt, nhưng mạnh hơn ở chỗ thay vì chỉ lọc theo CSS selector, bạn truyền vào hàm kiểm tra tuỳ ý pred(n) (VD: "chứa checkbox", "chứa số tiền", "chứa chữ MoMo")
    // - Hãy tưởng tượng DOM như cây phả hệ, và closestWith giống như bạn đứng ở một thẻ con (el), rồi đi từng bậc lên cha → ông → cố... để hỏi từng người câu hỏi pred(n) — gặp ai trả lời "có" (truthy) đầu tiên thì chốt người đó và dừng ngay
    //  <div class="cart">                       <!-- bậc 3 (cố) -->
    //      <div class="row">                    <!-- bậc 2 (ông)  <-- có chứa checkbox! -->
    //          <input type="checkbox" />
    //          <div class="text-wrap">          <!-- bậc 1 (cha) -->
    //              <span>Tất cả (2)</span>      <!-- bậc 0 (chính el) -->
    //          </div>
    //      </div>
    //  </div>

    // VD: closestWith(spanEl, (a) => a.querySelector('input[type="checkbox"]'), 4)

    // Vòng i	Thẻ n đang đứng	            Gọi pred(n) (có checkbox bên trong không?)	    Hành động
    // i = 0	<span>Tất cả (2)</span>	    null (Không)	                                Leo lên cha: n = n.parentElement
    // i = 1	<div class="text-wrap">	    null (Không)	                                Leo lên cha: n = n.parentElement
    // i = 2	<div class="row">	        <input type="checkbox"> (Có)	                return <div class="row"> và dừng luôn!
    // => Tóm lại 1 câu: closestWith(el, pred, maxDepth) = "Từ el, leo ngược lên tối đa maxDepth thẻ cha, trả về thẻ cha gần nhất thoả điều kiện pred."
    function closestWith(el, pred, maxDepth = 5) {
        let n = el;
        // - Dấu phẩy , ở phần 3 không phải thêm phần thứ 4, mà là toán tử dấu phẩy (comma operator) — cho phép viết nhiều lệnh cập nhật chạy cùng lúc sau mỗi vòng lặp (i++ xong rồi n = n.parentElement)
        // - Viết gộp vào phần 3 giúp đỡ phải viết n = n.parentElement ở cuối thân vòng lặp, và kể cả khi có continue thì n vẫn tự nhảy lên thẻ cha
        // - Nó tương đương hoàn toàn với cách viết quen thuộc: for (let i = 0; n && i <= maxDepth; i++)
        for (let i = 0; n && i <= maxDepth; i++, n = n.parentElement) {
        //  [Phần 1]    [Phần 2]                 [Phần 3]
            try {
                if (pred(n)) return n;
            } catch (e) {
                log.debug('closestWith predicate lỗi', e);
            }
        }
        return null;
    }

    // === Tìm nhãn khớp với re (VD: "Tổng tiền hàng"), rồi leo lên thẻ cha cùng hàng để đọc ra con số tiền nằm cạnh nhãn đó (dạng số nguyên VNĐ) ===
    // VD: readAmountByLabel(/^tổng tiền hàng$/)
    // <div class="order-summary">
    //      <div class="summary-row">                 <!-- bậc 1 (cha của label) -->
    //          <span>Tổng tiền hàng</span>           <!-- bậc 0 (chính là label) -->
    //          <strong>15.990.000đ</strong>
    //      </div>
    // </div>
    function readAmountByLabel(re) {
        // - Kết quả: label = <span>Tổng tiền hàng</span>
        const label = findByText(re, { maxLen: 60 });
        if (!label) return null;

        // - Kết quả: labelText = "tổng tiền hàng"
        const labelText = norm(label.textContent);

        // - Tạo hàm phụ rest(a): truyền vào một thẻ a, nó lấy toàn bộ text của a rồi xoá bỏ phần chữ của nhãn (labelText) đi, chỉ giữ lại phần chữ còn lại trong thẻ a
        // - Đảm bảo chỉ đọc tiền ở phần giá trị bên cạnh, không bị dính chữ (hoặc số, nếu có) nằm trong chính nhãn
        const rest = (a) => norm(a.textContent).replace(labelText, '');

        // - Bậc 0 (<span>):                        rest(<span>Tổng tiền hàng</span>)  → "" (rỗng)      → firstMoney("") là null                           → leo tiếp
        // - Bậc 1 (<div class="summary-row">):     rest(<div class="summary-row">...) → " 15.990.000đ" → firstMoney(" 15.990.000đ") ra 15990000 (!= null) → Chốt row = <div class="summary-row">!
        const row = closestWith(label, (a) => firstMoney(rest(a)) != null, 3);
        return row ? firstMoney(rest(row)) : null;
    }

    /* ============================================================
     * ĐIỀU KHIỂN CHẠY / DỪNG
     * ============================================================ */
    let currentCtrl = null;

    // === Kiểm tra người dùng đã bấm nút "Dừng" chưa; nếu rồi thì ném AbortError để thoát ngay khỏi chuỗi thao tác hiện tại ===
    function checkAbort() {
        if (currentCtrl && currentCtrl.signal.aborted) throw new AbortError();
    }

    function sleep(ms) {
        const signal = currentCtrl && currentCtrl.signal;
        return new Promise((resolve, reject) => {
            if (signal && signal.aborted) return reject(new AbortError());
            const onAbort = () => {
                clearTimeout(timer);
                reject(new AbortError());
            };
            const timer = setTimeout(() => {
                if (signal) signal.removeEventListener('abort', onAbort);
                resolve();
            }, ms);
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
        });
    }

    // Sleep không bị huỷ, dùng cho dọn dẹp (đóng popup) trong finally.
    const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function waitFor(fn, { timeout = CONFIG.waitTimeoutMs, interval = 250 } = {}) {
        // - Tính sẵn mốc thời gian hết hạn
        const end = Date.now() + timeout;

        // - Vòng lặp vô hạn (tương đương while (true)), chỉ thoát ra khi có kết quả, hết giờ, hoặc bị người dùng dừng
        for (; ;) {
            // - Kiểm tra ngay đầu mỗi vòng xem người dùng đã bấm ⏹ Dừng chưa → nếu rồi thì ném AbortError thoát ngay
            checkAbort();

            let res = null;

            try {
                res = fn();
            } catch (e) {
                log.debug('waitFor predicate lỗi', e);
            }

            if (res) return res;

            if (Date.now() >= end) return null;

            // - Nghỉ interval rồi quay lại đầu vòng lặp hỏi fn() tiếp (dùng sleep nên nếu bấm ⏹ Dừng đúng lúc đang nghỉ, nó cũng huỷ ngay lập tức chứ không đợi hết interval)
            await sleep(interval);
        }
    }

    /* ============================================================
     * CLICK AN TOÀN
     * ============================================================ */
    /**
     * @param {Element} [opts.trustedScope] Popup do CHÍNH script mở (vd popup voucher). Nút "Xác nhận"/"Hoàn tất"
     *   bên trong nó được phép bấm. Không miễn trừ mọi modal nói chung, vì hộp thoại
     *   "Xác nhận đặt hàng" của trang cũng là modal.
     */
    function safeClick(el, { force = false, trustedScope = null } = {}) {
        if (!el || !el.isConnected || ui.contains(el)) return false;

        if (!force && isDisabledEl(el)) {
            log.debug('Bỏ qua click phần tử disabled', el);
            return false;
        }

        // - Bình thường ở trang payment-info, safeClick chặn cứng mọi nút có chữ "Xác nhận" / "Hoàn tất" / "Đặt hàng" để không bao giờ thanh toán nhầm
        // - Nhưng nút đồng ý bên trong popup mã giảm giá đôi khi cũng tên là "Xác nhận" hoặc "Hoàn tất"
        // - Truyền { trustedScope: modal } nghĩa là: "Riêng nút nằm bên trong đúng popup voucher này thì cho phép bấm; còn mọi nút 'Xác nhận'/'Hoàn tất' khác ở ngoài (kể cả popup xác nhận đặt hàng của web) vẫn bị chặn cứng!"
        // - trustedScope là "vùng DOM đáng tin cậy" (cụ thể là chính thẻ popup voucher modal mà script vừa chủ động mở ra)
        if (getRoute() === 'payment') {
            const btn = el.closest('button, a, [role="button"]') || el;

            const trusted = !!trustedScope && trustedScope.isConnected && trustedScope.contains(btn);

            if (!trusted && FORBIDDEN_FINAL_RE.test(norm(btn.textContent))) {
                log.error('Đã chặn click vào nút thanh toán cuối:', norm(btn.textContent));
                return false;
            }
        }

        try {
            // - block: 'center' (chiều dọc): Đưa el ra chính giữa màn hình — tránh bị thanh header dính phía trên hoặc thanh tổng tiền dính phía dưới che mất (giúp elementFromPoint ngay sau đó bắn trúng đúng el)
            // - inline: 'nearest' (chiều ngang): Nếu el đã nằm gọn trong khung ngang rồi thì đứng yên không cuộn ngang; chỉ cuộn ít nhất có thể nếu bị khuất ra mép trái/phải
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
        } catch (_) { /* phần tử SVG cũ có thể không hỗ trợ */ }

        let target = el;
        const r = el.getBoundingClientRect();
        let x = 0;
        let y = 0;
        // - Tính toạ độ chính giữa của el rồi tìm đúng thẻ con đang nằm trên cùng tại điểm giữa đó để click (giống người dùng trỏ chuột vào tâm nút), tránh trúng nút "X" xoá giá trị của dropdown
        if (r.width > 0 && r.height > 0) {
            x = r.left + r.width / 2;
            y = r.top + r.height / 2;

            const hit = document.elementFromPoint(x, y);
            if (hit && el.contains(hit)) target = hit;
        }

        // + Các thuộc tính giúp sự kiện giả lập giống hệt sự kiện do trình duyệt tạo khi bạn click thật
        // - bubbles: (nổi bọt) cho phép sự kiện lan từ thẻ con target ngược lên lần lượt các thẻ cha → ông → document
        // - cancelable: Cho phép code của trang web gọi ev.preventDefault() để chặn hành vi mặc định (vd thẻ <a> dùng để mở popup thay vì nhảy link). Nếu không truyền, mặc định JS đặt cancelable: false khiến preventDefault() của Vue/Nuxt bị vô hiệu
        // - view: window: Gắn đối tượng cửa sổ trình duyệt hiện tại (window) vào sự kiện (theo chuẩn UIEvent), tránh lỗi ở một số thư viện UI có đọc ev.view để xử lý focus/toạ độ
        // - button: Báo hiệu đây là nút chuột trái (0 = chuột trái, 1 = chuột giữa, 2 = chuột phải)
        const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 };
        try {
            target.dispatchEvent(new PointerEvent('pointerdown', opts));
            target.dispatchEvent(new MouseEvent('mousedown', opts));
            target.dispatchEvent(new PointerEvent('pointerup', opts));
            target.dispatchEvent(new MouseEvent('mouseup', opts));

            target.click();

            return true;
        } catch (e) {
            log.warn('Click thất bại', e);
            return false;
        }
    }

    // === Tick (hoặc bỏ tick) checkbox/radio có kiểm chứng: thử click lần lượt từ chính ô input -> label bọc/liên kết -> khung chứa cho tới khi trạng thái đổi đúng wantChecked ===
    async function clickToggle(ctrl, container, wantChecked = true) {
        if (isChecked(ctrl) === wantChecked) return true;

        // + Tại sao phải có danh sách candidates thay vì chỉ click ctrl?
        // - Nhiều web hiện đại (Vue/Nuxt) hay ẩn thẻ <input type="checkbox|radio"> thật đi rồi vẽ ô tick giả bằng <label> hoặc <div> bên ngoài. Click trúng 1 chỗ có thể không ăn, nên hàm chuẩn bị 5 ứng viên theo thứ tự ưu tiên:
        // 1) isVisible(ctrl) ? ctrl : null => chính thẻ ctrl (nếu đang hiện)
        // 2) ctrl.closest('label') => thẻ <label> bọc bên ngoài ctrl
        // 3) ctrl.labels && ctrl.labels[0] => thẻ <label for="..."> liên kết qua id (kể cả khi nằm ngang hàng, không bọc ctrl)
        // 4) container => khung thẻ chứa do nơi gọi truyền vào (vd cả thẻ voucher hoặc cả dòng MoMo)
        // 5) ctrl => phương án cuối: thử click thẳng vào chính ctrl dù nó đang ẩn
        const candidates = [
            isVisible(ctrl) ? ctrl : null,
            ctrl.closest('label'),
            ctrl.labels && ctrl.labels[0],
            container,
            ctrl,
        ].filter(Boolean);

        for (const c of new Set(candidates)) {
            safeClick(c, { force: c === ctrl });

            // - Chờ tối đa 1.5s xem trạng thái thật sự đã đổi chưa; đổi rồi thì trả về true ngay lập tức, chưa đổi thì thử ứng viên tiếp theo
            if (await waitFor(() => isChecked(ctrl) === wantChecked, { timeout: 1500 })) {
                return true;
            }
        }

        return false;
    }

    // === Giả lập thao tác bấm phím Esc trên phần tử đang focus để đóng popup/dropdown đang mở ===
    // VD: Không tìm thấy nút X trên modal voucher hoặc dropdown không có chi nhánh phù hợp -> bắn Esc để tự đóng lại
    function pressEscape() {
        const target = document.activeElement || document.body;
        for (const type of ['keydown', 'keyup']) {
            // - Bắn đủ cặp keydown rồi keyup với key: 'Escape', keyCode: 27 và bubbles: true (cho sự kiện nổi bọt lên document/window) để khớp được với cả listener mới lẫn thư viện UI cũ
            target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
        }
    }

    /* ============================================================
     * POPUP (MODAL)
     * ============================================================ */
    const MODAL_SEL =
        '[role="dialog"], [aria-modal="true"], .modal, [class*="modal"], [class*="Modal"], [class*="popup"], [class*="Popup"], [class*="drawer"]';

    // === Lấy danh sách các popup/modal thật đang hiển thị trên trang (bỏ qua UI của script, tooltip nhỏ hoặc khung rỗng không có nút bấm) ===
    // VD: popup chọn mã giảm giá đang mở -> nằm trong kết quả; toast thông báo nhỏ hoặc nút nổi của script -> bị loại
    function visibleModals() {
        const uiRoot = document.getElementById('cps-auto-root');
        return [...document.querySelectorAll(MODAL_SEL)].filter(
            // - m !== document.body: Loại thẳng thẻ <body> của trang web — để dù thư viện UI có gắn bất kỳ class nào chứa chữ modal / popup lên <body> (vd has-modal, modal-active, modal-open...) thì <body> cũng không bao giờ bị nhận nhầm thành popup
            // - document.documentElement: chính là thẻ gốc <html> của trang web. Giống như BootstrapVue gắn class modal-open lên <body>, nhiều thư viện UI khác lại gắn class modal-open / popup-open lên thẻ <html> để khoá cuộn trang khi mở popup — nên m !== document.documentElement chặn không cho thẻ <html> bị bắt nhầm thành modal
            // + !/\b(modal|popup|drawer)-(open|backdrop)\b/i.test(classOf(m)): Loại bỏ các thẻ mang class giả modal (không phải hộp thoại popup thật). Dấu \b bắt đúng nguyên từ, cờ i bỏ qua hoa/thường, dấu ! phía trước để loại bỏ các thẻ khớp mẫu này
            //      - modal-open / popup-open / drawer-open: class đánh dấu trạng thái hay bị gắn lên khung bọc toàn trang (<body>, #__nuxt, .app-wrapper) mỗi khi mở popup
            //      - modal-backdrop / popup-backdrop / drawer-backdrop: lớp nền tối mờ phủ phía sau popup (không chứa nội dung voucher)
            // - uiRoot là khung nút nổi #cps-auto-root của chính script (được gắn thẳng vào document.body). Một popup/modal thật của web không bao giờ bọc lấy uiRoot — chỉ có những thẻ bọc cả trang mới chứa uiRoot
            // - !m.contains(uiRoot): loại bất kỳ thẻ m nào đang ôm trọn cả uiRoot (lớp chốt chặn dự phòng thêm để chắc chắn không nhận nhầm khung toàn trang làm modal)
            // - !ui.contains(m): loại trừ giao diện nổi của chính script (#cps-auto-root)
            // - isVisible(m): chỉ lấy modal đang thực sự hiển thị trên màn hình
            // - m.getBoundingClientRect().height > 80: loại các thanh thông báo nhỏ, tooltip, hoặc overlay chưa bung nội dung
            // - m.querySelector('button, [role="button"], input'): đảm bảo bên trong có ít nhất 1 nút bấm hoặc ô nhập (đúng đặc trưng của popup tương tác như modal chọn voucher, tránh nhận nhầm banner/ảnh popup trang trí)
            (m) =>
                m !== document.body &&
                m !== document.documentElement &&
                !/\b(modal|popup|drawer)-(open|backdrop)\b/i.test(classOf(m)) &&
                !ui.contains(m) &&
                (!uiRoot || !m.contains(uiRoot)) &&
                isVisible(m) &&
                m.getBoundingClientRect().height > 80 &&
                m.querySelector('button, [role="button"], input')
        );
    }

    // === Tìm popup mới xuất hiện sau khi click (so với danh sách before chụp trước đó) và chọn thẻ bọc ngoài cùng của popup đó ===
    function newestModal(before) {
        // - Trước khi bấm nút mở popup voucher, script chụp lại các modal đang có sẵn vào before = new Set(visibleModals()) (VD popup chat hỗ trợ, banner khuyến mãi...)
        // - Sau khi bấm nút, dòng này lấy danh sách các modal hiện tại rồi loại bỏ những cái đã có trong before → fresh chỉ còn lại các thẻ modal vừa mới xuất hiện
        const fresh = visibleModals().filter((m) => !before.has(m));
        // - Vấn đề: Một popup thật trên web thường có nhiều thẻ lồng nhau cùng khớp MODEL_SEL ([class*="modal"]):
        // Ví dụ:
        // <div class="voucher-modal">                <!-- (1) Ngoài cùng -->
        //      <div class="modal-header">...</div>   <!-- (2) Con bên trong -->
        //      <div class="modal-content">...</div>  <!-- (3) Con bên trong -->
        // </div>

        // - Lúc này fresh chứa cả 3 thẻ [(1), (2), (3)]. Nếu lấy nhầm (2) thì bên trong không có danh sách voucher!
        // - Cách lọc: Tìm thẻ m đầu tiên mà không có thẻ o nào khác trong fresh bao bọc lấy nó (o !== m && o.contains(m))

        // - m1 = <div class="voucher-modal">
        // - m2 = <div class="modal-header">
        // - m3 = <div class="modal-content">

        // - Còn o (viết tắt của other — phần tử khác) cũng chính là từng phần tử trong mảng fresh (m1, m2, m3), được đem ra so sánh cặp đôi với m (giống 2 vòng for lồng nhau)
        // - Vòng ngoài fresh.find((m) => ...): chọn ứng viên m để kiểm tra
        // - Vòng trong fresh.some((o) => o !== m && o.contains(m)): hỏi từng thằng o trong fresh: "Ê o (khác m), mày có đang bọc lấy m không?"

        // + Xét m = m2 (modal-header):
        // - So với o = m1: m1 !== m2 và m1.contains(m2) → true! (Có thằng bọc lấy m2 → m2 không phải ngoài cùng → bỏ)

        // + Xét m = m1 (voucher-modal):
        // - So với o = m1: o !== m là false (bỏ qua chính mình)
        // - So với o = m2: m2.contains(m1) → false
        // - So với o = m3: m3.contains(m1) → false
        // → Không có o nào bọc lấy m1 (some ra false, đảo dấu ! thành true) → Chốt lấy m1

        // - Ngược với findAllByText lấy thẻ sâu nhất, thì newestModal lấy thẻ ngoài cùng để ôm trọn cả header, danh sách voucher lẫn nút Xác nhận/Đóng bên trong
        return fresh.find((m) => !fresh.some((o) => o !== m && o.contains(m))) || null;
    }

    // === Đóng popup modal theo 3 cách dự phòng: bấm nút close (aria/class) -> bấm nút chữ "Đóng/×/✕" -> bấm Esc ===
    async function closeModal(modal) {
        if (!modal || !isVisible(modal)) return;

        const closeBtn = [
            ...modal.querySelectorAll('[aria-label*="close" i], [aria-label*="đóng" i], [class*="close"], [class*="Close"]'),
        ].find(isVisible);

        if (closeBtn) {
            safeClick(closeBtn);
        }
        else {
            const textBtn = findByText(/^(đóng|×|✕)$/, { root: modal });
            if (textBtn) {
                safeClick(textBtn);
            }
            else {
                pressEscape();
            }
        }

        // - Tại sao dùng rawSleep mà không dùng sleep? Vì closeModal được gọi trong finally của applyBestVoucher. Nếu người dùng vừa bấm ⏹ Dừng, 
        // sleep sẽ ném AbortError ngay lập tức khiến việc chờ đóng popup bị đứt giữa chừng; còn rawSleep bỏ qua tín hiệu abort để dọn dẹp cho trọn vẹn
        for (let i = 0; i < 8 && isVisible(modal); i++) await rawSleep(150);

        if (isVisible(modal)) {
            pressEscape();
            log.warn('Popup có thể vẫn đang mở, vui lòng tự đóng.');
        }
    }

    /* ============================================================
     * VOUCHER
     * ============================================================ */
    const VOUCHER_ACTION_TEXT = /^(áp dụng|chọn|dùng ngay|sử dụng|dùng|lấy mã|bỏ chọn|đã áp dụng|đang áp dụng|đã chọn)$/;
    const VOUCHER_APPLIED_TEXT = /^(bỏ chọn|đã áp dụng|đang áp dụng|đã chọn)$/;
    const VOUCHER_INELIGIBLE = /(không đủ điều kiện|chưa đủ điều kiện|chưa thỏa|chưa đạt|không áp dụng|hết hạn|hết lượt|đã hết|mua thêm)/;

    // === Quét popup modal để gom danh sách các thẻ voucher đang hiển thị, phân biệt 2 kiểu UI (tick radio/checkbox hoặc bấm nút "Áp dụng") ===
    // - Mỗi thẻ trả về { action, card, text, selected, usable, mode } để applyBestVoucher chấm điểm và chọn mã giảm nhiều nhất
    function collectVoucherCards(modal) {
        // - Ưu tiên tìm radio/checkbox custom vẽ bằng div (vd .mvc__radio của CellphoneS); sau đó mới tìm radio/checkbox chuẩn; cuối cùng là nút chữ
        let mode = 'custom-select';
        let actions = [...modal.querySelectorAll('.mvc__radio, .mvc__checkbox, [class*="__radio"], [class*="__checkbox"]')].filter(isVisible);
        if (!actions.length) {
            mode = 'select';
            actions = [...modal.querySelectorAll(`${RADIO_SEL}, ${CHECKBOX_SEL}`)];
        }
        if (!actions.length) {
            // - Nếu không có radio/checkbox → chuyển sang mode = 'button', tìm các nút đang hiện có chữ khớp VOUCHER_ACTION_TEXT (áp dụng, chọn, dùng ngay, bỏ chọn, đã áp dụng...)
            mode = 'button';
            actions = [...modal.querySelectorAll('button, a, [role="button"]')].filter(
                (b) => isVisible(b) && VOUCHER_ACTION_TEXT.test(norm(b.textContent))
            );
        }

        const countIn = (node) => actions.reduce((n, a) => n + (node.contains(a) ? 1 : 0), 0);

        const cards = actions.map((action) => {
            let card = action;

            // - Dùng countIn + vòng while leo ngược lên thẻ cha chừng nào chưa chạm modal và thẻ cha vẫn chỉ chứa đúng 1 action → card ôm trọn nội dung mô tả của riêng voucher đó
            // VD
            //  <div class="voucher-modal">                         <!-- modal (countIn = 2) -->
            //      <div class="voucher-list">                      <!-- countIn = 2 -> DỪNG LEO! -->
            //          <div class="voucher-card">                  <!-- countIn = 1 -> CHỐT `card` Ở ĐÂY! -->
            //              <div>Giảm 200k đơn từ 2 triệu</div>
            //              <div class="btn-wrap">                  <!-- countIn = 1 -> leo tiếp -->
            //                  <button>Áp dụng</button>            <!-- điểm bắt đầu: `action` -->
            //              </div>
            //          </div>
            //          <div class="voucher-card">                 <!-- voucher #2 -->
            //              <div>Giảm 100k</div>
            //              <button>Áp dụng</button>
            //          </div>
            //      </div>
            //  </div>

            // + Chạy vòng while từ <button>Áp dụng</button> của voucher #1:
            // 1: Cha là <div class="btn-wrap"> (countIn = 1) → leo lên card = btn-wrap.
            // 2: Cha là <div class="voucher-card"> (countIn = 1) → leo lên card = voucher-card.
            // 3: Cha là <div class="voucher-list"> (countIn = 2, chứa cả nút của voucher #2) → DỪNG!
            // → Kết quả: card dừng chính xác ở <div class="voucher-card"> (ôm trọn chữ "Giảm 200k đơn từ 2 triệu" của riêng voucher #1, không dính chữ của voucher #2)
            while (card.parentElement && card.parentElement !== modal && countIn(card.parentElement) === 1) {
                card = card.parentElement;
            }

            const text = norm(card.innerText || card.textContent);

            // - mode === 'select' → kiểm tra ô tick chuẩn đang được chọn
            // - mode === 'custom-select' → kiểm tra class active/selected/checked trên nút tròn custom (vd mvc__radio--checked / mvc--selected)
            // - mode === 'button' → kiểm tra chữ nút đang là "bỏ chọn" / "đã áp dụng" / "đã chọn" hoặc thẻ card đang có class/ARIA active
            const selected =
                mode === 'select'
                    ? isChecked(action)
                    : mode === 'custom-select'
                        ? isActiveLike(action) || isActiveLike(card)
                        : VOUCHER_APPLIED_TEXT.test(norm(action.textContent)) || isActiveLike(card);

            const usable =
                !isDisabledEl(action) &&
                !isDisabledEl(card) &&
                // - text.length >= 10 → loại nút lẻ không kèm mô tả voucher
                // VD: Ở đáy popup thường có nút <button>Áp dụng</button> đứng riêng 1 mình (chỉ có 7 ký tự, không có mô tả giảm giá). Không lọc thì nó bị gom nhầm vào danh sách thẻ voucher
                text.length >= 10 &&
                // - Đảm bảo không có chữ "không đủ điều kiện", "hết hạn", "hết lượt", "mua thêm"...
                // VD: Nhiều web không gắn disabled lên nút của voucher chưa đủ điều kiện (chỉ làm mờ bằng CSS hoặc bấm vào mới hiện toast báo lỗi "Mua thêm 500k để dùng mã giảm 300k")
                // Không có check này thì script sẽ tưởng mã "Giảm 300k (mua thêm 500k)" là mã ngon nhất rồi bấm vào đó, bỏ lỡ mã giảm 100k thật sự dùng được!
                !VOUCHER_INELIGIBLE.test(text) &&
                // VD: Đầu popup mã giảm giá lúc nào cũng có khung: [ Nhập mã giảm giá... ] [ Áp dụng ] (và đôi khi dòng placeholder hoặc chú thích kế bên có nhắc tới số tiền, VD "Nhập mã giảm đến 500k")
                // Nên nếu không loại thẻ chứa ô <input> thì script có thể tưởng khung nhập mã thủ công là một voucher rồi bấm nút "Áp dụng" khi ô đang trống. Loại ô nhập mã thủ công
                !card.querySelector('input[type="text"], input:not([type])');

            return { action, card, text, selected, usable, mode };
        });

        return cards.filter((c) => isVisible(c.card));
    }

    // === Mở popup "Áp dụng mã giảm giá", quét và chấm điểm toàn bộ voucher khả dụng theo tổng đơn hàng để chọn mã giảm nhiều nhất rồi xác nhận và luôn đóng gọn popup ===
    async function applyBestVoucher(report) {
        // + Tìm nút mở popup voucher (khớp cả lúc chưa áp mã "Áp dụng mã giảm giá" lẫn lúc đã áp sẵn từ giỏ hàng)
        const label = await waitFor(
            () => findByText(/^(áp dụng mã giảm giá|đã áp dụng .*mã.*|mã giảm giá|mã khuyến mãi)$/),
            { timeout: 4000 }
        );
        if (!label) {
            log.info('Không thấy mục "Áp dụng mã giảm giá" – bỏ qua.');
            report.push('Voucher: không có mục mã');
            return;
        }

        const OPENER_RE = /^(chọn|thay đổi|đổi mã|đổi)$/;

        // - Leo lên tối đa 4 cấp tìm nút cùng hàng khớp Chọn / Thay đổi / Đổi mã / Đổi
        const row = closestWith(label, (a) => findByText(OPENER_RE, { root: a }), 4);

        const opener = (row && findByText(OPENER_RE, { root: row })) || label;

        // + Mở popup & bắt đúng modal mới xuất hiện

        // - Chụp danh sách modal cũ
        const before = new Set(visibleModals());

        if (!safeClick(opener)) return;

        const modal = await waitFor(() => newestModal(before), { timeout: 5000 });
        if (!modal) {
            log.warn('Không mở được popup mã giảm giá.');
            report.push('Voucher: không mở được popup');
            return;
        }

        try {
            // - collectVoucherCards(modal).length: Chờ tối đa 5 giây tới khi có ít nhất 1 thẻ voucher
            // - /(không có|chưa có) (mã|voucher|ưu đãi)/.test(norm(modal.textContent): Chờ tối đa 5 giây tới khi thấy chữ không có / chưa có mã/voucher/ưu đãi
            await waitFor(
                () => collectVoucherCards(modal).length || /(không có|chưa có) (mã|voucher|ưu đãi)/.test(norm(modal.textContent)),
                { timeout: 5000 }
            );

            // - Chờ cho danh sách render đủ
            await sleep(300);

            // + Chấm điểm & chọn mã giảm nhiều nhất

            const orderTotal = readAmountByLabel(/^tổng tiền hàng$/) ?? readAmountByLabel(/^tổng tiền$/) ?? 0;

            // - Gom toàn bộ thẻ voucher đang hiển thị trong popup (gồm cả thẻ dùng được lẫn không dùng được)
            const all = collectVoucherCards(modal);

            const candidates = all
                // - Loại bỏ voucher bị khoá / không đủ điều kiện / ô nhập mã tay
                .filter((c) => c.usable)
                // - Lúc mới quét ra, mỗi thẻ voucher c chỉ mới có chữ mô tả thô (c.text), chưa có số tiền giảm (value) hay trạng thái đủ điều kiện (eligible)
                // - Dòng .map(...) này chấm điểm từng thẻ bằng estimateDiscount rồi gộp thẳng kết quả vào chính object c (nhờ ...), để 2 bước ngay dưới lọc và sắp xếp được
                .map((c) => ({ ...c, ...estimateDiscount(c.text, orderTotal) }))
                // - Bỏ mã chưa đạt đơn tối thiểu hoặc không đọc ra tiền giảm
                .filter((c) => c.eligible && c.value > 0)
                // - Xếp từ giảm nhiều nhất xuống thấp nhất
                .sort((a, b) => b.value - a.value);

            if (!candidates.length) {
                log.info(`Không có voucher khả dụng (đã quét ${all.length} mục).`);
                report.push('Voucher: không có');
                return;
            }

            const best = candidates[0];
            const name = best.text.slice(0, 60);
            log.info(`Voucher tốt nhất ~${fmt(best.value)}: ${name}`, candidates);

            if (best.selected) {
                // - Giữ nguyên (không click lại kẻo thành bỏ chọn)
                log.info('Voucher tốt nhất đã được áp dụng sẵn.');
            } else if (best.mode === 'select') {
                // - Chưa chọn → dùng clickToggle (kiểu radio/checkbox chuẩn)
                await clickToggle(best.action, best.card, true);
            } else if (best.mode === 'custom-select') {
                // - Radio/checkbox custom vẽ bằng div (vd .mvc__radio): bấm vòng tròn, nếu chưa active thì bấm cả thẻ voucher
                safeClick(best.action);
                const selectedOk = await waitFor(() => isActiveLike(best.action) || isActiveLike(best.card), { timeout: 1500 });
                if (!selectedOk) {
                    safeClick(best.card);
                    await waitFor(() => isActiveLike(best.action) || isActiveLike(best.card), { timeout: 1500 });
                }
            } else {
                safeClick(best.action);
            }

            await sleep(CONFIG.stepDelayMs);

            // - Chỉ bấm nút xác nhận ở footer: loại nút nằm trong thẻ voucher, nút bị disabled và nút "Áp dụng" của ô nhập mã thủ công ở đầu popup
            if (isVisible(modal)) {
                const confirmRe =
                    best.mode === 'button' ? /^(xác nhận|đồng ý|xong|hoàn tất)$/ : /^(áp dụng|xác nhận|đồng ý|xong|hoàn tất)$/;

                // + Danh sách các nút xác nhận hợp lệ ở footer của modal. Tìm mọi chữ khớp confirmRe trong modal, leo lên thẻ <button> bọc ngoài, rồi lọc qua 3 màng lọc:
                // - 1) Không nằm bên trong thẻ voucher nào
                // - 2) Không bị disabled
                // - 3) Không nằm chung khung với ô <input> nhập mã tay (chặn đứng nút "Áp dụng" ở đầu popup)
                const confirmBtns = findAllByText(confirmRe, { root: modal })
                    .map((b) => b.closest('button, [role="button"]') || b)
                    .filter(
                        (btn) =>
                            !all.some((c) => c.card.contains(btn)) &&
                            !isDisabledEl(btn) &&
                            // - (a) => a !== modal && a.querySelector('input[type="text"], input:not([type])'): tức là từ nút btn, leo lên tối đa 2 cấp thẻ cha (a) để xem nút này có đang nằm chung khung với ô nhập mã tay hay không
                            !closestWith(btn, (a) => a !== modal && a.querySelector('input[type="text"], input:not([type])'), 2)
                    );

                // - Chốt đúng 1 nút cuối cùng để bấm. Ưu tiên nút ghi rõ Xác nhận / Đồng ý / Xong / Hoàn tất. Nếu không có thì lấy nút cuối cùng (vì nút xác nhận luôn nằm ở đáy popup)
                const confirm =
                    confirmBtns.find((btn) => /^(xác nhận|đồng ý|xong|hoàn tất)$/.test(norm(btn.textContent))) ||
                    confirmBtns[confirmBtns.length - 1] ||
                    null;

                if (confirm) {
                    safeClick(confirm, { trustedScope: modal });
                    await sleep(CONFIG.stepDelayMs);
                }
            }

            report.push(`Voucher ~${fmt(best.value)}`);
        } finally {
            await closeModal(modal);
        }
    }

    /* ============================================================
     * TRANG GIỎ HÀNG
     * ============================================================ */
    const EMPTY_CART_RE = /(giỏ hàng (của bạn )?(đang )?trống|chưa có sản phẩm nào|không có sản phẩm nào trong giỏ)/;

    // === Tìm nhãn "Tất cả" và ô checkbox chọn tất cả ở đầu danh sách giỏ hàng. Hàm này vừa dùng để kiểm tra giỏ hàng đã tải xong chưa, vừa dùng để lấy checkbox cần tick ===
    // VD:
    // <div class="cart-select-all">         <!-- bậc 1 (row: có chứa checkbox!) -->
    //  <input type="checkbox" />            <!-- cb -->
    //  <span>Tất cả (3)</span>              <!-- bậc 0 (label) -->
    // </div>

    // 1) label = <span>Tất cả (3)</span>
    // 2) closestWith leo từ <span> (bậc 0: không có checkbox) → lên <div class="cart-select-all"> (bậc 1: thấy <input type="checkbox">) → chốt row = <div class="cart-select-all">

    // Kết quả Output:
    // {
    //   label: <span>Tất cả (3)</span>,
    //   cb: <input type="checkbox" />
    // }
    function findSelectAll() {
        // - ^tất cả → bắt buộc bắt đầu bằng "tất cả"
        // - (\s*\(\d+\))? → phần tuỳ chọn (? = có cũng được, không có cũng được): khoảng trắng (nếu có) + dấu ngoặc đơn chứa số lượng sản phẩm
        // - Khớp được: "Tất cả", "Tất cả (2)", "Tất cả(10)". Không khớp: "Tất cả sản phẩm", "Xem tất cả"
        const label = findByText(/^tất cả(\s*\(\d+\))?$/, { maxLen: 30 });
        if (!label) return null;

        // - Từ thẻ label, leo ngược lên tối đa 4 cấp thẻ cha để tìm khung dòng gần nhất (row) có chứa ô checkbox (input[type="checkbox"] hoặc [role="checkbox"])
        const row = closestWith(label, (a) => a.querySelector(CHECKBOX_SEL), 4);
        return { label, cb: row ? row.querySelector(CHECKBOX_SEL) : null };
    }

    const SERVICE_RE = /(bảo hành|bảo hiểm|hóa đơn|hoá đơn|xuất vat|công ty|dịch vụ|đặc quyền)/;

    // === Checkbox của các dòng sản phẩm. Phạm vi là khung chung nhỏ nhất chứa "Tất cả" và các checkbox khác; không tìm thấy khung thì trả về rỗng, không quét cả trang ===
    // VD
    //  <div class="cart-list">                                         <!-- scope (chứa 3 checkbox) -->
    //      <div><input id="all" type="checkbox"> Tất cả</div>
    //      <div class="product-card">                                  <!-- chứa 2 checkbox trong `all` -> dừng leo ở dưới đây -->
    //          <div class="product-row">                               <!-- own của cb1 (chứa 1 cb): "iPhone 16 Pro" -> Giữ ✅ -->
    //              <input id="cb1" type="checkbox"> iPhone 16 Pro
    //          </div>
    //          <div class="warranty-row">                              <!-- own của cb2 (chứa 1 cb): "Bảo hành mở rộng" -> Loại ❌ -->
    //              <input id="cb2" type="checkbox"> Bảo hành mở rộng 12 tháng
    //          </div>
    //      </div>
    //  </div>

    // Kết quả: [ <input id="cb1"> ] (chỉ lấy đúng sản phẩm, không tick nhầm gói bảo hành)
    function productCheckboxes(sa) {
        // - sa là viết tắt của Select All — chính là object { label, cb } trả về từ hàm findSelectAll()
        if (!sa) return [];

        // - sa.label → thẻ chữ "Tất cả (n)". sa.cb → ô checkbox "Tất cả" đi kèm
        const anchor = sa.cb || sa.label;

        // - Từ nút "Tất cả" (anchor), leo lên tối đa 8 cấp tìm khung giỏ hàng nhỏ nhất chứa ít nhất 2 checkbox ("Tất cả" + ít nhất 1 sản phẩm)
        const scope = closestWith(anchor, (a) => a.querySelectorAll(CHECKBOX_SEL).length >= 2, 8);
        if (!scope) return [];

        // - Lấy toàn bộ checkbox bên trong scope, trừ chính checkbox "Tất cả" và UI của script
        const all = [...scope.querySelectorAll(CHECKBOX_SEL)].filter((cb) => cb !== sa.cb && !ui.contains(cb));

        // - Hàm đếm xem bên trong thẻ node đang chứa bao nhiêu checkbox thuộc danh sách all
        const countIn = (node) => all.reduce((n, c) => n + (node.contains(c) ? 1 : 0), 0);

        return all.filter((cb) => {
            let own = cb;
            // - own.parentElement: Phải còn thẻ cha phía trên (phòng trường hợp lên tới đỉnh <html> bị null)
            // - own.parentElement !== scope: Không được leo chạm vào khung tổng scope của cả giỏ hàng (vì scope chứa cả chữ "Tất cả" và các phần khác ngoài dòng sản phẩm)
            // - countIn(own.parentElement) === 1: (điều kiện quan trọng nhất) → Thẻ cha chỉ được chứa đúng 1 checkbox duy nhất (là chính cb)
            // Nếu thẻ cha chứa ≥ 2 checkbox nghĩa là đã leo sang khung chung bọc cả sản phẩm khác hoặc cả dòng bảo hành bên cạnh → dừng ngay, giữ own ở đúng ranh giới riêng của cb để đọc own.textContent không bị dính chữ của checkbox khác
            for (let i = 0; i < 6 && own.parentElement && own.parentElement !== scope && countIn(own.parentElement) === 1; i++) {
                own = own.parentElement;
            }

            // - Nếu text có chữ "bảo hành", "hoá đơn", "dịch vụ"... thì loại bỏ
            return !SERVICE_RE.test(norm(own.textContent));
        });
    }

    function findBuyButton() {
        const btns = [...document.querySelectorAll('button, a, [role="button"], [class*="btn"]')].filter(
            (b) => !ui.contains(b) && isVisible(b) && !isDisabledEl(b) && /^mua ngay/.test(norm(b.textContent))
        );
        // Ưu tiên nút "MUA NGAY (n)" với n > 0 ở khung Thông tin đơn hàng.
        for (const b of btns) {
            const m = norm(b.textContent).match(/^mua ngay\s*\((\d+)\)/);
            if (m && Number(m[1]) > 0) return { el: b, count: Number(m[1]) };
        }
        return null;
    }

    // === Điều phối toàn bộ quy trình tự động trên trang /cart theo thứ tự: Chờ giỏ hàng tải -> Tick chọn tất cả sản phẩm (có tick bù an toàn) -> Áp mã giảm giá tốt nhất -> Bấm MUA NGAY và chờ chuyển trang ===
    async function handleCart(report) {
        const status = await step(
            'Chờ giỏ hàng tải',
            () =>
                // - Kiểm tra 3 trạng thái: thấy nút "Tất cả" → 'ready'; thấy chữ giỏ hàng trống (EMPTY_CART_RE) → 'empty'; quá giờ chưa thấy cả 2 → null
                waitFor(() => (findSelectAll() ? 'ready' : findByText(EMPTY_CART_RE, { maxLen: 150 }) ? 'empty' : null)),
            { critical: true }
        );

        if (status === 'empty') {
            throw new StopError('Giỏ hàng đang trống.');
        }

        if (!status) {
            throw new StopError('Không tải được giỏ hàng (chưa đăng nhập hoặc giao diện đã thay đổi).');
        }

        await step('Chọn tất cả sản phẩm', async () => {
            const sa = findSelectAll();
            if (sa && sa.cb && !isDisabledEl(sa.cb)) {
                if (!(await clickToggle(sa.cb, sa.label, true))) {
                    log.warn('Không tick được "Tất cả".');
                }
            } else if (sa) {
                // - Nếu không tìm thấy cb thì click thẳng sa.label
                safeClick(sa.label);
            }

            await sleep(CONFIG.stepDelayMs);

            // - Lấy lại nút "Tất cả" bản mới nhất (phòng trường hợp Vue vừa render lại DOM sau khi click)
            const fresh = findSelectAll();
            // - Quét danh sách checkbox của riêng các dòng sản phẩm (đã loại nút "Tất cả" và các checkbox bảo hành/hoá đơn)
            const items = productCheckboxes(fresh);

            const skipped = items.filter(isDisabledEl).length;

            // - Chỉ tick bù khi "Tất cả" thất bại; chỉ tick checkbox của dòng sản phẩm, không bao giờ đụng checkbox dịch vụ (bảo hành mở rộng, xuất hoá đơn...)
            const selectAllOk = !!(fresh && fresh.cb && isChecked(fresh.cb));
            if (!selectAllOk) {
                log.warn('"Tất cả" chưa được tick, tick từng sản phẩm.');
                for (const cb of items) {
                    if (!isDisabledEl(cb) && !isChecked(cb)) {
                        await clickToggle(cb, null, true);
                    }
                }
            }

            if (skipped) {
                log.warn(`${skipped} sản phẩm không chọn được (hết hàng/ngừng bán).`);
                report.push(`${skipped} SP không chọn được`);
            }
        });

        await step('Áp mã giảm giá (giỏ hàng)', () => applyBestVoucher(report));

        await step(
            'Bấm MUA NGAY',
            async () => {
                const buy = await waitFor(findBuyButton, { timeout: 6000 });
                if (!buy) {
                    throw new StopError('Nút MUA NGAY chưa khả dụng (chưa chọn được sản phẩm nào?).');
                }

                log.info(`Bấm MUA NGAY (${buy.count} sản phẩm)...`);

                const fromPath = location.pathname;

                if (!safeClick(buy.el)) {
                    throw new StopError('Không bấm được nút MUA NGAY.');
                }

                // - Chờ cho location.pathname đổi sang trang khác (/cart/payment-info). Không chuyển được thì dừng và báo người dùng kiểm tra thông báo trên trang
                const moved = await waitFor(() => location.pathname !== fromPath, { timeout: CONFIG.navigationTimeoutMs });

                if (!moved) {
                    throw new StopError('Đã bấm MUA NGAY nhưng không chuyển trang – xem thông báo trên trang.');
                }
            },
            { critical: true }
        );
    }

    /* ============================================================
     * DROPDOWN (Tỉnh / Quận / Cửa hàng)
     * ============================================================ */
    const FIELD_LABELS = ['tỉnh/thành phố', 'quận/huyện', 'phường/xã', 'cửa hàng', 'địa chỉ nhà', 'ghi chú'];
    const TRIGGER_SEL =
        'select, [role="combobox"], input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), [class*="select"], [class*="Select"], [class*="dropdown"]';
    const OPTION_SEL = '[role="option"], li, [class*="option"], [class*="item"]';

    // === Từ tên nhãn (VD "tỉnh/thành phố"), leo ngược tối đa 5 cấp thẻ cha để tìm đúng khung chứa (field) và ô bấm mở dropdown (trigger) của riêng trường đó
    function locateField(labelText) {
        // - Tìm thẻ nhãn khớp đúng labelText, cho phép có thêm dấu * bắt buộc ở cuối (VD "Quận/Huyện" hay "Quận/Huyện *" đều khớp)
        // - Trong RegExp, mấy ký tự như ., *, +, ?, (, ), [, ] là lệnh đặc biệt, không phải chữ bình thường. escapeRe làm nhiệm vụ bằng cách thêm dấu \ đằng trước để RegExp coi chúng là chữ thường
        // VD: Nếu không dùng escapeRe thì: new RegExp("^TP (HCM)$").test("TP (HCM)")  // -> false
        // - Vì RegExp hiểu (...) là cú pháp gom nhóm, nên nó đi tìm "TP HCM" chứ không tìm dấu ngoặc đơn! Nếu chuỗi lỡ có mỗi 1 dấu ( lẻ như "TP (HCM" thì còn crash luôn SyntaxError
        const label = findByText(new RegExp(`^${escapeRe(labelText)}\\s*\\*?$`), { maxLen: 40 });
        if (!label) return null;

        // - Lấy tên 2 trường còn lại (VD đang tìm "tỉnh/thành phố" thì others = ["quận/huyện", "cửa hàng"]) để làm ranh giới chặn
        const others = FIELD_LABELS.filter((l) => l !== labelText);

        let node = label;

        for (let i = 0; i < 5 && node.parentElement; i++) {
            node = node.parentElement;
            const t = norm(node.textContent);

            // - Nếu thẻ cha đã ôm luôn tên trường khác thì dừng ngay, tránh lấy nhầm dropdown của ô bên cạnh
            if (others.some((l) => t.includes(l))) break;

            const trigger = pickTrigger(node, label);
            if (trigger) return { label, field: node, trigger };
        }

        return null;
    }

    // === Trong khung của 1 ô nhập (VD khung "Quận/Huyện"), thường có rất nhiều thẻ con lồng nhau (label, div, input, nút × xoá...) — pickTrigger làm nhiệm vụ nhặt ra đúng 1 thẻ chuẩn nhất để bấm mở dropdown (ưu tiên <select> → combobox → <input> → div dropdown), tránh bấm nhầm vào chữ nhãn hay nút × xoá giá trị ===
    // VD:
    //  <div class="form-group">
    //      <label class="select-label">Quận/Huyện *</label>      <!-- label -->
    //      <div class="select-box">                              <!-- khớp [class*="select"] -->
    //          <input type="text" value="Quận Gò Vấp" />         <!-- khớp input -->
    //          <button class="select-clear">×</button>           <!-- khớp [class*="select"] nhưng dính "clear" -->
    //      </div>
    //  </div>

    // Bước 1: querySelectorAll(TRIGGER_SEL) bắt được 4 thẻ: <label>, <div class="select-box">, <input>, <button class="select-clear">
    // - <label> bị loại vì c === label
    // - <button class="select-clear"> bị loại vì dính /clear|close/i
    // - Còn lại cands = [<div class="select-box">, <input>]

    // Bước 2: So thứ tự ưu tiên: không có <select> và combobox → tới ưu tiên #3 (input đang hiện) → chốt lấy <input> (thay vì <div> ở ưu tiên #4)
    // Output: <input type="text" value="Quận Gò Vấp" />
    function pickTrigger(field, label) {
        // - c !== label: không lấy chính thẻ label
        // - !c.contains(label): không lấy thẻ cha bọc luôn cả label
        // - !label.contains(c): không lấy thẻ con nằm bên trong label
        // - !/clear|close/i.test(classOf(c): không lấy nút dấu ✕ xoá giá trị (thường có class select-clear / close)
        const cands = [...field.querySelectorAll(TRIGGER_SEL)].filter(
            (c) => c !== label && !c.contains(label) && !label.contains(c) && !/clear|close/i.test(classOf(c))
        );

        return (
            // - <select> chuẩn HTML vì thao tác trực tiếp bằng selectNative siêu ổn định
            cands.find((c) => c.tagName === 'SELECT') ||
            // - dropdown custom chuẩn ARIA
            cands.find((c) => c.getAttribute('role') === 'combobox') ||
            // - ô <input> đang hiện
            cands.find((c) => c.tagName === 'INPUT' && isVisible(c)) ||
            // - bất kỳ div/button nào khác có class select/dropdown đang hiện
            cands.find(isVisible) ||
            null
        );
    }

    // === Đọc giá trị hiện đang được chọn của 1 ô dropdown (hỗ trợ cả <select> chuẩn, <input>, lẫn dropdown custom bằng div/span) ===
    // VD: ô "Quận/Huyện *" đang chọn "Quận Gò Vấp" -> trả về "Quận Gò Vấp" (hoặc " quận gò vấp" nếu đọc từ textContent)

    //  <div class="form-group">               <!-- field: cả khung bọc của riêng ô này -->
    //      <label>Tỉnh/Thành phố *</label>    <!-- label: dòng chữ tiêu đề của ô -->
    //      <input value="Hồ Chí Minh" />      <!-- trigger: ô/nút để bấm mở dropdown -->
    //  </div>

    // - field: Khung cha nhỏ nhất chứa cả label lẫn ô chọn của riêng trường đó (không chứa trường khác)
    // - label: Nhãn tên trường (vd "Tỉnh/Thành phố *")
    // - trigger: Phần tử trực tiếp để bấm mở danh sách dropdown (hoặc thẻ <select> / <input>)
    function readFieldValue({ field, label, trigger }) {
        if (trigger.tagName === 'SELECT') {
            return trigger.selectedOptions[0]?.textContent || '';
        }

        // - Thẻ Dropdown: Nếu chính trigger là <input> hoặc bên trong field có <input> hiển thị (bỏ qua input[type="hidden"] vì nó hay lưu ID như "79" chứ không phải tên "Hồ Chí Minh"), và nó đang có chữ (input.value)
        const input = trigger.tagName === 'INPUT' ? trigger : field.querySelector('input:not([type="hidden"])');
        if (input && input.value) {
            return input.value;
        }

        // - Dropdown custom (chỉ dùng <div>/<span>, không có <select>/<input>). Lấy toàn bộ chữ của khung field rồi xoá bỏ phần chữ của label đi, phần còn lại chính là giá trị đang chọn
        // VD: field có text "tỉnh/thành phố * hồ chí minh" → bỏ "tỉnh/thành phố *" → còn " hồ chí minh"
        return norm(field.textContent).replace(norm(label.textContent), '');
    }

    // === Lấy danh sách các mục lựa chọn (option) đang hiển thị của dropdown, chỉ giữ thẻ sâu nhất (bỏ thẻ bọc danh sách bên ngoài) ===
    // VD:
    //  <div class="select-options">                        <!-- cands[0]: chứa 2 con trong set -> Loại ❌ -->
    //      <li class="option-item">59 Quang Trung</li>     <!-- cands[1]: không chứa con nào trong set -> Giữ ✅ -->
    //      <li class="option-item">157 Nguyễn Oanh</li>    <!-- cands[2]: không chứa con nào trong set -> Giữ ✅ -->
    //  </div>
    // => Kết quả: [<li class="option-item">59 Quang Trung</li>, <li class="option-item">157 Nguyễn Oanh</li>]
    function visibleOptions() {
        const cands = [...document.querySelectorAll(OPTION_SEL)].filter((el) => {
            if (ui.contains(el) || !isVisible(el)) return false;

            const len = norm(el.textContent).length;
            return len > 0 && len <= 150;
        });

        const set = new Set(cands);

        // + Với mỗi el, kiểm tra xem bên trong el có thẻ con cháu d nào cũng nằm trong set không:
        // - Nếu có → el chỉ là thẻ bọc danh sách bên ngoài (VD <div class="select-options"> khi quận chỉ có 1–2 cửa hàng nên tổng text vẫn <= 150 ký tự) → Loại
        // - Nếu không → el là mục lựa chọn sâu nhất → Giữ
        return cands.filter((el) => ![...el.querySelectorAll(OPTION_SEL)].some((d) => set.has(d)));
    }

    // === Chọn phần tử đầu tiên trong options khớp theo đúng thứ tự ưu tiên của mảng targets (so khớp không dấu/hoa thường) ===
    // VD: options có [Lê Quang Định, Quang Trung], targets = ['Quang Trung', 'Nguyễn Oanh', 'Lê Quang Định'] -> chọn Quang Trung
    function pickByPriority(options, targets) {
        for (const target of targets) {
            const hit = options.find((o) => fold(o.textContent).includes(fold(target)));
            if (hit) {
                return {
                    el: hit, target
                };
            }
        }

        return null;
    }

    function selectNative(select, targets, allowAny) {
        const opts = [...select.options].filter((o) => o.value && !o.disabled);

        // - Tìm option khớp theo đúng thứ tự ưu tiên trong targets
        let pick = pickByPriority(opts, targets);

        if (!pick && allowAny && opts[0]) {
            pick = {
                el: opts[0],
                target: opts[0].textContent
            };
        }

        if (!pick) return null;

        select.value = pick.el.value;

        // - Lý do: Trong Vue/Nuxt/React, nếu chỉ gán select.value = ... bằng JS thì framework không biết giá trị đã đổi (nên sẽ không gọi API load danh sách Quận/Huyện hay Cửa hàng phụ thuộc);
        // bắn 2 sự kiện này để kích hoạt reactive giống hệt như người dùng tự chọn bằng tay
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));

        return norm(pick.el.textContent);
    }

    /** Tự động chọn giá trị mong muốn cho 1 ô dropdown theo tên nhãn (labelText), hỗ trợ cả <select> chuẩn lẫn dropdown custom */
    /**
     * @param {string[]} targets  Danh sách tên khớp.
     * @param {'alias'|'priority'} opts.mode  'alias': các tên đều tương đương (Quận Gò Vấp = Gò Vấp), giá trị hiện tại
     *   khớp bất kỳ tên nào là xong. 'priority': thứ tự ưu tiên (cửa hàng), chỉ bỏ qua khi đang chọn đúng mục đầu tiên.
     */
    async function selectDropdown(labelText, targets, { timeout = CONFIG.waitTimeoutMs, allowAny = false, mode = 'alias' } = {}) {
        // - Tìm ô dropdown (locateField)
        const found = await waitFor(() => locateField(labelText), { timeout });
        if (!found) {
            log.warn(`Không thấy ô "${labelText}".`);
            return null;
        }

        // + Kiểm tra xem đã chọn sẵn đúng giá trị chưa
        // - mode === 'alias' (Tỉnh/Quận): chỉ cần current khớp bất kỳ tên nào trong targets (vd "TP HCM" hay "Gò Vấp") → xong luôn, khỏi mở lại dropdown
        // - mode === 'priority' (Cửa hàng): chỉ bỏ qua khi current khớp đúng ưu tiên #1 (targets.slice(0, 1), tức "Quang Trung"); nếu đang chọn "Nguyễn Oanh" thì vẫn mở dropdown kiểm tra xem "Quang Trung" có hàng không
        const current = readFieldValue(found);
        if (matchesAny(current, mode === 'priority' ? targets.slice(0, 1) : targets)) {
            log.info(`"${labelText}" đã là "${current}".`);
            return current;
        }

        // - Chờ tối đa 4 giây để ô phụ thuộc (VD Quận chờ Tỉnh) load xong và hết bị disabled
        await waitFor(() => !isDisabledEl(found.trigger), { timeout: 4000 });

        if (found.trigger.tagName === 'SELECT') return selectNative(found.trigger, targets, allowAny);

        // + Mở dropdown custom & lấy danh sách lựa chọn mới xuất hiện:
        // - Chụp danh sách option cũ
        const before = new Set(visibleOptions());

        safeClick(found.trigger);

        // - Không mở được thì bấm Esc cho gọn và trả null
        const opened = await waitFor(() => visibleOptions().some((o) => !before.has(o)), { timeout: 4000 });
        if (!opened) {
            log.warn(`Dropdown "${labelText}" không mở / không có lựa chọn.`);
            pressEscape();
            return null;
        }

        // -  Mở được thì nghỉ 300ms cho API load đủ danh sách
        await sleep(300);

        // - Lọc lấy các option mới mở ra
        // - !before.has(o): bỏ mọi thẻ li / item vốn đã hiện sẵn trước khi bấm mở
        // - !found.label.contains(o): tránh lấy nhầm thẻ con nằm bên trong chính nhãn label của ô dropdown đó. loại bỏ o nếu nó chính là nhãn label (hoặc thẻ con của label) — phòng trường hợp khi mở dropdown, Vue re-render lại thẻ nhãn (vd <label class="field-item">Quận/Huyện</label>) khiến nó bị coi là phần tử mới và lọt nhầm vào danh sách lựa chọn options
        // VD
        // - o là <label>Quận/Huyện</label>: found.label.contains(o) = true (vì chính nó chứa nó) → đảo dấu ! thành false → Loại ❌
        // - o là <li>Quận Gò Vấp</li>: found.label.contains(o) = false (nằm riêng bên ngoài) → đảo dấu ! thành true → Giữ ✅
        const options = visibleOptions().filter((o) => !before.has(o) && !found.label.contains(o));
        let pick = pickByPriority(options, targets);

        if (!pick && allowAny && options[0]) pick = { el: options[0], target: norm(options[0].textContent) };

        if (!pick) {
            log.warn(`"${labelText}": không có lựa chọn ưu tiên. Có:`, options.map((o) => norm(o.textContent)));
            pressEscape();
            return null;
        }

        const chosen = norm(pick.el.textContent);

        safeClick(pick.el);
        const ok = await waitFor(
            () => {
                const f = locateField(labelText);
                // - Kiểm tra ô dropdown f vẫn còn trên trang và giá trị đang hiển thị bên trong đã thực sự đổi sang pick.target hay chưa
                // VD: Vừa click "59 Quang Trung" (pick.target = "Quang Trung") → đọc lại readFieldValue(f) ra "59 Quang Trung, Gò Vấp" → khớp matchesAny → trả về true
                return f && matchesAny(readFieldValue(f), [pick.target]);
            },
            { timeout: 3000 }
        );
        if (!ok) log.warn(`Đã click "${chosen}" cho "${labelText}" nhưng chưa xác nhận được giá trị.`);

        await sleep(CONFIG.stepDelayMs);

        return chosen;
    }

    /* ============================================================
     * TRANG PAYMENT-INFO
     * ============================================================ */
    // === Chuyển hình thức nhận hàng sang tab "Nhận tại cửa hàng" (nếu đang chọn sẵn thì bỏ qua), rồi chờ form chọn Tỉnh/Quận hiện ra ===
    async function selectPickup() {
        const tab = await waitFor(() => findByText(/^nhận tại cửa hàng$/), { timeout: 5000 });
        if (!tab) {
            log.warn('Không thấy lựa chọn "Nhận tại cửa hàng".');
            return;
        }

        // - Vì findByText trả về thẻ sâu nhất (VD <span>), nên tìm ngược lên thẻ nút/tab/label gần nhất để bấm cho chắc ăn
        const clickable = tab.closest('button, [role="tab"], [role="radio"], label, a') || tab;

        // - Kiểm tra xem trang đã ở sẵn chế độ "Nhận tại cửa hàng" chưa (tab đang active hoặc ô chọn "Cửa hàng" đã hiện sẵn). Nếu rồi thì thoát luôn, khỏi click thừa
        if (isActiveLike(clickable) || locateField('cửa hàng')) {
            log.info('Đang ở chế độ Nhận tại cửa hàng.');
            return;
        }

        // - Click chuyển tab
        safeClick(clickable);

        // - Chờ tối đa 4 giây cho tới khi ô "Tỉnh/Thành phố" hiện ra (hoặc tab đổi sang active)
        await waitFor(() => locateField('tỉnh/thành phố') || isActiveLike(clickable), { timeout: 4000 });

        // - Chờ cho form ổn định trước khi chọn Tỉnh/Quận/Cửa hàng
        await sleep(CONFIG.stepDelayMs);
    }

    // === Chuyển hình thức nhận hàng sang tab "Giao hàng tận nơi" (nếu đang chọn sẵn thì bỏ qua), rồi chờ ô Phường/Xã hiện ra ===
    async function selectDelivery() {
        const tab = await waitFor(() => findByText(/^giao hàng tận nơi$/), { timeout: 5000 });
        if (!tab) {
            log.warn('Không thấy lựa chọn "Giao hàng tận nơi".');
            return;
        }

        const clickable = tab.closest('button, [role="tab"], [role="radio"], label, a') || tab;
        if (isActiveLike(clickable) || locateField('phường/xã')) {
            log.info('Đang ở chế độ Giao hàng tận nơi.');
            return;
        }

        safeClick(clickable);

        await waitFor(() => locateField('phường/xã') || isActiveLike(clickable), { timeout: 4000 });

        await sleep(CONFIG.stepDelayMs);
    }

    // === Điền chữ vào thẻ <input>/<textarea> theo chuẩn reactive (Vue/Nuxt/React nhận được v-model) ===
    function setNativeInputValue(el, value) {
        // - Chọn đúng nguyên mẫu (prototype) gốc của trình duyệt tuỳ theo el là <textarea> hay <input>
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;

        // - Lấy ra hàm set gốc của trình duyệt cho thuộc tính value (tránh trường hợp React/framework đã ghi đè el.value để theo dõi thay đổi, khiến việc gán thẳng bị bỏ qua)
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

        // - Với các web dùng Vue/Nuxt/React, gán thẳng el.value = "998/68/5 Quang Trung" chỉ đổi chữ hiển thị bên ngoài, còn biến state bên trong (v-model / useState) vẫn đang là chuỗi rỗng → lúc bạn bấm thanh toán web sẽ báo "Vui lòng nhập địa chỉ nhà"!
        // - Gọi hàm set gốc đó lên el để ghi chữ value vào ô nhập (nếu không lấy được setter thì fallback về el.value = value)
        if (setter) {
            setter.call(el, value);
        }
        else {
            el.value = value;
        }

        // - input: kích hoạt v-model / onChange cập nhật state ngay lập tức giống lúc bạn gõ phím.
        // - change: báo đã hoàn tất thay đổi giá trị.
        // - blur: báo đã rời khỏi ô nhập — kích hoạt luôn bước validate form (vd tắt dòng báo đỏ "Không được để trống" nếu có)
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
    }

    // === Chờ và tìm đúng ô <input>/<textarea> theo nhãn labelRe (hoặc theo placeholderSel dự phòng), rồi điền value bằng setNativeInputValue ===
    async function fillTextField(labelRe, value, { placeholderSel = null, timeout = 5000 } = {}) {
        const INPUT_SEL = 'textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])';

        const findInput = () => {
            const label = findByText(labelRe, { maxLen: 50 });

            // + Tầng 1 (tìm theo nhãn labelRe)
            if (label) {
                const labelNorm = norm(label.textContent);

                // - Danh sách tên các ô khác (VD đang tìm "địa chỉ nhà" -> others = ['tỉnh/thành phố', 'quận/huyện', 'phường/xã', 'cửa hàng', 'ghi chú']).
                // Khi leo lên thẻ cha, hễ gặp tên ô nào trong others là dừng ngay để không điền nhầm sang ô bên cạnh
                const others = FIELD_LABELS.filter((l) => !labelNorm.includes(l));

                let node = label;

                // - Leo ngược từ label lên tối đa 4 cấp thẻ cha
                for (let i = 0; i < 4 && node.parentElement; i++) {
                    // - Nếu node đã ôm sang tên trường khác (others.some(...)) → break ngay, không lấy nhầm ô của trường bên cạnh
                    node = node.parentElement;
                    const t = norm(node.textContent);

                    // - Hễ leo lên tới thẻ cha có chứa tên của bất kỳ ô nào trong others, vòng lặp dừng ngay để không bao giờ điền nhầm "998/68/5 Quang Trung" vào ô "Phường/Xã" hay "Ghi chú"
                    if (others.some((l) => t.includes(l))) break;

                    const input = [...node.querySelectorAll(INPUT_SEL)].find((el) => !ui.contains(el) && isVisible(el));

                    if (input) return input;
                }
            }

            // + Tầng 2 (dự phòng theo placeholderSel)
            if (placeholderSel) {
                return [...document.querySelectorAll(placeholderSel)].find((el) => !ui.contains(el) && isVisible(el)) || null;
            }

            return null;
        };

        const input = await waitFor(findInput, { timeout });
        if (!input) {
            log.warn(`Không thấy ô nhập "${labelRe}".`);
            return false;
        }

        // - Nếu ô đã điền sẵn đúng chữ đó rồi thì bỏ qua, khỏi gõ lại
        if (norm(input.value) === norm(value)) {
            log.info(`Ô "${labelRe}" đã có sẵn giá trị.`);
            return true;
        }

        input.focus();

        setNativeInputValue(input, value);

        await sleep(CONFIG.stepDelayMs);

        return true;
    }

    const KNOWN_METHODS = [
        /^thanh toán tại cửa hàng$/, /^chuyển khoản/, /^vnpay$/, /^momo$/, /^qua thẻ/, /^zalopay$/,
        /^shopeepay$/, /^kredivo$/, /^fundiin$/, /^trả góp/, /^apple pay$/, /^samsung pay$/, /^onepay$/,
    ];
    const PROMO_RE = /(giảm|hoàn tiền|hoàn \d|cashback|nhập ưu đãi|ưu đãi tại cổng|khuyến mãi|voucher|tặng)/;

    // === Quét khung section để thu thập toàn bộ phương thức thanh toán kèm thông tin (tên, có ưu đãi không, có phải MoMo không, đang chọn/bị khoá không) ===
    // - Hỗ trợ 2 kiểu giao diện: dùng nút radio chuẩn hoặc thẻ div/button không có radio (tìm theo danh sách KNOWN_METHODS)

    // Input (section):
    // VD:
    // <div class="payment-section">
    //      <div class="pay-card">
    //          <input type="radio" name="pay" />
    //          <div>MoMo</div>
    //          <div>Giảm 50k cho đơn từ 1 triệu</div>
    //      </div>
    //      <div class="pay-card is-disabled">
    //          <input type="radio" name="pay" disabled />
    //          <div>Kredivo</div>
    //          <div>Giảm 200k - Không khả dụng</div>
    //      </div>
    // </div>

    // Output:
    // [
    //     {
    //         item: <div class="pay-card">...</div>,
    //         radio: <input type="radio" name="pay" />,
    //         name: "MoMo",
    //         text: "momo giảm 50k cho đơn từ 1 triệu",
    //         disabled: false,
    //         isPreferred: true,   // khớp /momo/
    //         hasPromo: true,      // có chữ "giảm"
    //         selected: false
    //     },
    //     {
    //         item: <div class="pay-card is-disabled">...</div>,
    //         radio: <input type="radio" name="pay" disabled />,
    //         name: "Kredivo",
    //         text: "kredivo giảm 200k - không khả dụng",
    //         disabled: true,      // bị khoá -> sẽ bị bỏ qua ở selectPaymentMethod
    //         isPreferred: false,
    //         hasPromo: true,
    //         selected: false
    //     }
    // ]
    function collectPaymentMethods(section) {
        let markers = [...section.querySelectorAll(RADIO_SEL)];

        // + Tại sao là >= 2 thay vì >= 1:
        // - Mục thanh toán luôn có nhiều lựa chọn (MoMo, VNPay, Chuyển khoản...). Nếu web dùng kiểu radio thật thì chắc chắn phải có ít nhất 2 nút radio
        // - Nếu trong khung vô tình chỉ có 1 nút radio lẻ (của tuỳ chọn khác nằm lẫn trong section), dùng >= 1 sẽ tưởng nhầm cả danh sách chỉ có 1 phương thức đó và bỏ sót hết MoMo/VNPay
        const byRadio = markers.length >= 2;

        if (!byRadio) {
            // - Nếu web không dùng radio (chỉ dùng thẻ <div> bấm chọn) → tìm theo danh sách tên quen thuộc KNOWN_METHODS (MoMo, VNPay, Chuyển khoản...)
            markers = KNOWN_METHODS.map((re) => findByText(re, { root: section, maxLen: 60 })).filter(Boolean);
        }

        // - Đếm xem bên trong thẻ node đang chứa bao nhiêu phần tử thuộc mảng markers
        const countIn = (node) => markers.reduce((n, m) => n + (node.contains(m) ? 1 : 0), 0);

        return markers.map((marker) => {
            let item = marker;

            // - Leo ngược lên thẻ cha để ôm trọn khung riêng của 1 phương thức (gồm cả tên + dòng mô tả ưu đãi), dừng lại trước khi chạm section hoặc khung chung chứa từ 2 phương thức trở lên
            while (item.parentElement && item.parentElement !== section && countIn(item.parentElement) === 1) {
                item = item.parentElement;
            }

            const radio = byRadio ? marker : null;
            const raw = item.innerText || item.textContent || '';
            const text = norm(raw);

            const name = (raw.split('\n').find((l) => l.trim()) || '').trim();
            return {
                // - item: thẻ bọc cả dòng phương thức (để click hoặc kiểm tra active)
                item,
                radio,
                // - name: dòng chữ đầu tiên không rỗng (VD "MoMo") để hiển thị gọn trên log/báo cáo
                name,
                // - text: toàn bộ chữ đã chuẩn hoá của thẻ (VD "momo giảm 50k cho đơn từ 1 triệu")
                text,
                // - disabled: không đủ/vượt hạn mức (vd ví trả sau) thì trang khoá phương thức đó
                disabled: isDisabledEl(item) || isDisabledEl(radio) || /(không khả dụng|tạm ngưng|bảo trì)/.test(text),
                isPreferred: CONFIG.preferredPayment.test(text),
                // - hasPromo: có chứa từ khoá ưu đãi (PROMO_RE: giảm, hoàn tiền, cashback, voucher...) không
                hasPromo: PROMO_RE.test(text),
                // - selected: đang được chọn sẵn hay chưa (isChecked nếu có radio, isActiveLike nếu không)
                selected: byRadio ? isChecked(marker) : isActiveLike(item),
            };
        });
    }

    // === Tự động chọn phương thức thanh toán tốt nhất trên /cart/payment-info; ưu tiên MoMo nếu có ưu đãi, nếu không thì chọn phương thức khả dụng khác có mức giảm ước lượng lớn nhất (hoặc để bạn tự chọn nếu không có ưu đãi nào) ===
    async function selectPaymentMethod(report) {
        // + Tìm khung phương thức thanh toán (section) & bung hết danh sách

        const heading = await waitFor(() => findByText(/^chọn phương thức thanh toán$/), { timeout: 5000 });
        if (!heading) {
            log.warn('Không thấy mục "Chọn phương thức thanh toán".');
            return;
        }

        // - Leo ngược lên tối đa 5 cấp thẻ cha để khoanh đúng cái khung bọc danh sách thanh toán (section) — nhận diện bằng việc bên trong khung đó có chứa chữ "momo", "vnpay" hoặc "chuyển khoản"
        // - Để các bước sau (bấm "Xem thêm", quét radio thanh toán) chỉ tìm trong đúng khung này, tránh bấm nhầm nút "Xem thêm" hay radio của phần khác trên trang
        const section = closestWith(heading, (a) => /momo|vnpay|chuyển khoản/.test(norm(a.textContent)), 5);
        if (!section) {
            log.warn('Không xác định được khung phương thức thanh toán.');
            return;
        }

        // - Nếu có nút "Xem thêm" bên trong section → click để bung đủ các ví/ngân hàng bị ẩn
        const more = findByText(/^xem thêm$/, { root: section });
        if (more) {
            safeClick(more);
            await sleep(600);
        }

        const total = readAmountByLabel(/^tổng tiền$/) ?? 0;

        // - Lấy danh sách phương thức thanh toán rồi gắn thêm mức giảm ước lượng value (VNĐ) để tiện xếp hạng
        const methods = collectPaymentMethods(section).map((m) => ({
            ...m,
            value: m.hasPromo ? estimateDiscount(m.text, total).value : 0,
        }));

        log.info('Phương thức thanh toán:', methods.map((m) => `${m.name} | ưu đãi=${m.hasPromo} ~${fmt(m.value)}`));

        if (!methods.length) {
            log.warn('Không đọc được danh sách phương thức thanh toán.');
            return;
        }

        // 1) MoMo có ưu đãi
        // 2) phương thức khác có ưu đãi lớn nhất
        // 3) (tuỳ chọn) MoMo

        // - Lấy danh sách các phương thức khả dụng
        const usable = methods.filter((m) => !m.disabled);

        // - Lấy danh sách các phương thức bị disabled (bị khoá do hạn mức/bảo trì)
        const disabled = methods.filter((m) => m.disabled);

        if (disabled.length) {
            log.info('Bỏ qua phương thức bị khoá:', disabled.map((m) => m.name));
        }

        const promos = usable.filter((m) => m.hasPromo);

        let chosen =
            // - MoMo có ưu đãi
            promos.find((m) => m.isPreferred) ||
            // - Phương thức khác có ưu đãi lớn nhất
            [...promos].sort((a, b) => b.value - a.value)[0] ||
            // - Vẫn chọn MoMo dù không có ưu đãi
            (CONFIG.fallbackToPreferredPayment ? usable.find((m) => m.isPreferred) : null);

        // - Nếu không có ưu đãi nào
        if (!chosen) {
            log.info('Không có phương thức nào có ưu đãi – để bạn tự chọn.');
            report.push('Thanh toán: tự chọn');
            return;
        }

        if (chosen.selected) {
            // - Giữ nguyên, không click lại
            log.info(`"${chosen.name}" đã được chọn sẵn.`);
        } else {
            const ok = chosen.radio
                ? await clickToggle(chosen.radio, chosen.item, true)
                // - Trường hợp không có radio → thì safeClick(chosen.item) rồi waitFor tối đa 2 giây xem thẻ đã chuyển sang isActiveLike chưa
                : safeClick(chosen.item) && !!(await waitFor(() => isActiveLike(chosen.item), { timeout: 2000 }));
            if (!ok) {
                log.warn(`Có thể chưa chọn được "${chosen.name}", vui lòng kiểm tra.`);
            }
        }

        report.push(`Thanh toán: ${chosen.name}`);
    }

    // === Nếu trang thanh toán hiện câu hỏi "Bạn có muốn xuất hóa đơn công ty không?" thì luôn tự tick chọn "Không" (hỗ trợ cả radio chuẩn lẫn custom) ===
    async function selectNoCompanyInvoice(report) {
        const prompt = findByText(/xuất (hóa|hoá) đơn công ty/, { maxLen: 100 });
        if (!prompt) return;

        const row = closestWith(prompt, (a) => findByText(/^không$/, { root: a, maxLen: 20 }), 4);
        if (!row) {
            log.warn('Thấy mục xuất hoá đơn công ty nhưng không tìm thấy lựa chọn "Không".');
            report.push('HĐ công ty: CHƯA CHỌN');
            return;
        }

        // - Tìm phần tử sâu nhất bên trong row có nội dung chính xác là "không"
        // VD: thẻ chữ <span>Không</span> hoặc <label for="vat-no">Không</label>
        const noLabel = findByText(/^không$/, { root: row, maxLen: 20 });

        // - Tìm mã liên kết for="..." để lát gọi document.getElementById(forId) lấy đúng thẻ <input> đi kèm — xử lý cho kiểu HTML mà <input> và <label> đứng tách rời nhau
        // VD: 
        // <input type="radio" id="vat-no" />
        // <label for="vat-no">
        //      <span>Không</span>
        // </label>
        // => Lúc này: noLabel là <span> còn closest('label') lấy được "vat-no"
        const forId = noLabel.closest('label')?.getAttribute('for') || noLabel.getAttribute('for');

        // - Leo ngược từ noLabel lên tối đa 3 cấp tìm khung bọc riêng của mục "Không" có chứa đúng 1 nút radio
        const ownWrap = closestWith(noLabel, (a) => a !== row && a.querySelectorAll(RADIO_SEL).length === 1, 3);

        // + noLabel.closest('label')?.control: Trong đó .control là thuộc tính có sẵn của thẻ <label> trong trình duyệt: tự trả về <input> đang liên kết với <label> đó
        //   Khớp kiểu: <label><input type="radio"> Không</label>
        // + forId && document.getElementById(forId): Thuộc tính for="vat-no" trỏ tới thẻ custom (VD <div id="vat-no" role="radio">), vì .control ở trên chỉ nhận thẻ form chuẩn (<input>)
        //   Khớp kiểu: 
        //      <div id="vat-no" role="radio"></div>
        //      <label for="vat-no">Không</label>
        // + ownWrap && ownWrap.querySelector(RADIO_SEL): Dùng khi web không xài <label> mà bọc từng lựa chọn bằng <div>
        //   Khớp kiểu:
        //      <div class="opt">
        //          <input type="radio">
        //          <span>Không</span>
        //      </div>
        // + noLabel.previousElementSibling?.matches?.(RADIO_SEL) ? noLabel.previousElementSibling : null: Phương án cuối khi cả "Có" lẫn "Không" xếp phẳng chung 1 thẻ cha, không có khung bọc riêng: kiểm tra thẻ đứng liền ngay trước noLabel (previousElementSibling) xem có phải radio không
        //   Khớp kiểu:
        //      <input type="radio"><span>Có</span>
        //      <input type="radio"><span>Không</span>
        const radio =
            noLabel.closest('label')?.control ||
            (forId && document.getElementById(forId)) ||
            (ownWrap && ownWrap.querySelector(RADIO_SEL)) ||
            (noLabel.previousElementSibling?.matches?.(RADIO_SEL) ? noLabel.previousElementSibling : null);

        let ok = true;
        if (radio) {
            if (isChecked(radio)) {
                log.info('Hoá đơn công ty: đã chọn sẵn "Không".');
            } else {
                ok = await clickToggle(radio, noLabel.closest('label') || ownWrap || noLabel.parentElement, true);
            }
        } else {
            // - 1) Ưu tiên thẻ <label>, <button> hoặc [role="radio"] bọc ngoài chữ "Không" (nơi thường gắn sự kiện click và class active)
            // - 2) Nếu không có thẻ trên, lấy thẻ cha trực tiếp bọc chung cả vòng tròn custom + chữ "Không"
            // - 3) Bấm thẳng vào chính thẻ chữ "Không"
            const clickable = noLabel.closest('label, button, [role="radio"]') || noLabel.parentElement || noLabel;
            if (isActiveLike(clickable)) {
                log.info('Hoá đơn công ty: đã chọn sẵn "Không".');
            } else {
                ok = safeClick(clickable) && !!(await waitFor(() => isActiveLike(clickable), { timeout: 2000 }));
            }
        }

        // - Chỉ báo "Không" khi đã xác nhận được trạng thái tick, tránh báo sai làm bạn bỏ sót
        if (!ok) log.warn('Không xác nhận được tick "Không" ở mục hoá đơn công ty.');
        report.push(ok ? 'HĐ công ty: Không' : 'HĐ công ty: CHƯA CHỌN');
    }

    // === Đọc "Tổng tiền" cuối cùng trên trang thanh toán; nếu vượt ngưỡng CONFIG.highValueThreshold thì bật window.alert nhắc kiểm tra kỹ ===
    function warnIfHighOrderTotal() {
        const total = readAmountByLabel(/^tổng tiền$/);

        if (total == null) {
            log.warn('Không đọc được tổng tiền – bỏ qua cảnh báo đơn giá trị cao.');
            return;
        }

        if (total > CONFIG.highValueThreshold) {
            const msg = `⚠️ Đơn hàng trên ${fmt(CONFIG.highValueThreshold)} (hiện tại: ${fmt(total)}).\nHãy kiểm tra kỹ sản phẩm, chi nhánh và ưu đãi trước khi bấm thanh toán!`;
            log.warn(msg);
            // - Chờ 800ms để UI kịp hiện "✅ Xong" và tiếng chuông phát hết trước khi alert tạm dừng tab
            setTimeout(() => window.alert(msg), 800);
        }
    }

    // === Cuộn mượt xuống nút "THANH TOÁN" ở cuối trang để bạn tiện kiểm tra và tự bấm (chỉ cuộn, không click) ===
    function scrollToPayButton() {
        const payBtn = [...document.querySelectorAll('button, a, [role="button"]')].find(
            (b) => !ui.contains(b) && isVisible(b) && FORBIDDEN_FINAL_RE.test(norm(b.textContent))
        );

        if (!payBtn) return;

        try {
            payBtn.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch (_) { /* ignore */ }
    }

    // === Điều phối toàn bộ quy trình tự động trên trang /cart/payment-info theo đúng thứ tự: Chờ trang tải -> Nhận tại cửa hàng -> Chọn Tỉnh -> Chọn Quận -> Chọn cửa hàng ưu tiên -> Không xuất HĐ công ty -> Áp mã lần 2 -> Chọn thanh toán có ưu đãi -> Cuộn tới nút THANH TOÁN -> Cảnh báo nếu > 10 triệu (Không bấm đặt hàng) ===
    async function handlePayment(report) {
        await step(
            'Chờ trang thanh toán tải',
            async () => {
                const ok = await waitFor(
                    () => findByText(/^chọn hình thức nhận hàng$/) || findByText(/^chọn phương thức thanh toán$/)
                );
                if (!ok) throw new StopError('Trang thanh toán chưa tải xong hoặc giao diện đã thay đổi.');
            },
            { critical: true }
        );

        // - Nếu tổng tiền >= 300k (đủ điều kiện miễn phí vận chuyển) thì hỏi người dùng có muốn chuyển sang Giao hàng tận nơi không
        const orderTotal = readAmountByLabel(/^tổng tiền$/);
        const useDelivery =
            orderTotal != null &&
            orderTotal >= CONFIG.freeShipThreshold &&
            window.confirm(
                `Đơn hàng (${fmt(orderTotal)}) đủ điều kiện MIỄN PHÍ GIAO HÀNG (từ ${fmt(CONFIG.freeShipThreshold)}).\n\n` +
                `• Bấm OK: Chọn "Giao hàng tận nơi" (${CONFIG.streetAddress}, ${CONFIG.ward[0]})\n` +
                `• Bấm Cancel: Giữ nguyên "Nhận tại cửa hàng"`
            );

        if (useDelivery) {
            await step('Chọn Giao hàng tận nơi', selectDelivery);

            const province = await step('Chọn Tỉnh/Thành phố', () => selectDropdown('tỉnh/thành phố', CONFIG.province));
            const district = province && (await step('Chọn Quận/Huyện', () => selectDropdown('quận/huyện', CONFIG.district)));
            const ward = district && (await step('Chọn Phường/Xã', () => selectDropdown('phường/xã', CONFIG.ward)));
            const addrOk = await step('Điền địa chỉ nhà', () => fillTextField(/^địa chỉ nhà\s*\*?$/, CONFIG.streetAddress));
            await step('Điền ghi chú giao hàng', () =>
                fillTextField(/^ghi chú(\s*\(nếu có\))?$/, CONFIG.deliveryNote, {
                    placeholderSel: 'textarea[placeholder*="ghi chú" i], input[placeholder*="ghi chú" i]',
                })
            );
            report.push(ward && addrOk ? `Giao tận nơi: ${CONFIG.streetAddress}, ${ward}` : 'Giao tận nơi: CHƯA ĐỦ THÔNG TIN');
        } else {
            // - Chuyển sang tab nhận tại cửa hàng (nếu đang chọn sẵn thì bỏ qua)
            await step('Chọn Nhận tại cửa hàng', selectPickup);

            const province = await step('Chọn Tỉnh/Thành phố', () => selectDropdown('tỉnh/thành phố', CONFIG.province));

            const district = province && (await step('Chọn Quận/Huyện', () => selectDropdown('quận/huyện', CONFIG.district)));
            if (district) {
                const store = await step('Chọn cửa hàng', () =>
                    selectDropdown('cửa hàng', CONFIG.storePriority, {
                        timeout: 6000,
                        allowAny: CONFIG.allowAnyStoreFallback,
                        mode: 'priority',
                    })
                );
                report.push(store ? `Cửa hàng: ${store}` : 'Cửa hàng: CHƯA CHỌN');
            } else {
                report.push('Địa điểm: CHƯA CHỌN');
            }
        }

        await step('Chọn không xuất HĐ công ty', () => selectNoCompanyInvoice(report));

        await step('Áp mã giảm giá (lần 2)', () => applyBestVoucher(report));

        await step('Chọn phương thức thanh toán', () => selectPaymentMethod(report));

        scrollToPayButton();

        warnIfHighOrderTotal();
    }

    /* ============================================================
     * TRẠNG THÁI (sessionStorage, có TTL)
     * ============================================================ */
    // === Lưu/đọc/xoá trạng thái "đang chạy auto" trong sessionStorage (sống qua lần chuyển/reload trang cùng tab, tự hết hạn sau 3 phút) ===
    // - Khi bấm mua ngay ở /cart sang /cart/payment-info, trang có thể reload làm mất hết biến JS trong RAM. sessionStorage giữ trạng thái sống qua lần reload đó, tách riêng theo từng tab, và tự xoá sạch khi đóng tab
    // - Ví dụ vòng đời thực tế
    // 1) Bấm "⚡ Auto Thanh Toán" trên /cart: State.write({ startedAt: 1700000000000, visits: { cart: 1 }, navigatedToCart: false }) → Lưu vào sessionStorage kèm updatedAt: 1700000000000
    // 2) Bấm "MUA NGAY" → trang reload sang /cart/payment-info (sau 5 giây): State.read() thấy 5 giây < 3 phút → trả về object state → script biết đang chạy dở nên tự động chạy tiếp handlePayment()
    // 3) Chạy xong (hoặc user để đó quá 3 phút không làm gì):
    //      - Chạy xong → State.clear() xoá sạch
    //      - Quá 3 phút mới quay lại → State.read() thấy quá TTL → tự clear() và trả về null (không bất ngờ tự chạy lại)
    const State = {
        read() {
            try {
                const s = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null');
                if (!s || typeof s !== 'object' || Date.now() - (s.updatedAt || 0) > CONFIG.stateTtlMs) {
                    if (s) {
                        this.clear();
                    }
                    return null;
                }

                // - visits là bộ đếm số lần script đã ghé từng trang (route) trong cùng 1 phiên chạy — mục đích duy nhất là chống vòng lặp chuyển trang vô hạn
                // - Chạy ở /cart → visits = { cart: 1 }. Chuyển sang /cart/payment-info → visits = { cart: 1, payment: 1 }
                // - Nếu trang web có lỗi (vd hết hàng hoặc session lỗi) rồi tự đá ngược về /cart liên tục → visits.cart tăng lên 2, rồi 3 (vượt CONFIG.maxVisitsPerRoute = 2) → script lập tức ném StopError dừng lại thay vì bấm MUA NGAY lặp đi lặp lại mãi
                s.visits = s.visits || {};
                return s;
            } catch (_) {
                this.clear();
                return null;
            }
        },
        write(s) {
            // - s là viết tắt của state - chính là object lưu trạng thái phiên chạy auto hiện tại (cũng là object được lưu vào sessionStorage)
            // {
            //   startedAt: 1700000000000,   // thời điểm bấm nút bắt đầu
            //   updatedAt: 1700000005000,   // thời điểm cập nhật gần nhất (tự gắn khi gọi write)
            //   visits: { cart: 1 },        // đếm số lần vào mỗi trang để chống vòng lặp
            //   navigatedToCart: false      // đã tự chuyển về /cart hay chưa
            // }
            try {
                sessionStorage.setItem(STATE_KEY, JSON.stringify({ ...s, updatedAt: Date.now() }));
            } catch (e) {
                log.warn('Không ghi được sessionStorage', e);
            }
        },
        clear() {
            try {
                sessionStorage.removeItem(STATE_KEY);
            } catch (_) { /* ignore */ }
        },
    };

    function getRoute(path = location.pathname) {
        // - Xoá hết các dấu / thừa ở cuối đường dẫn (VD: "/cart///" → "/cart"). Riêng trang chủ "/" sau khi xoá sẽ thành "", nên || '/' giữ lại thành "/"
        const p = path.replace(/\/+$/, '') || '/';

        if (p === '/cart') return 'cart';
        if (p === '/cart/payment-info') return 'payment';
        if (p.startsWith('/cart/')) return 'cart-other';

        return 'other';
    }

    /* ============================================================
     * ÂM THANH (Web Audio, không cần file mp3)
     * ============================================================ */
    let audioCtx = null;

    // === Tạo (1 lần) và đánh thức AudioContext. Gọi ngay lúc bấm nút vì trình duyệt chỉ cho phát tiếng sau khi người dùng đã tương tác với trang ===
    // - Trình duyệt (Chrome/Safari) có luật chống spam âm thanh (Autoplay Policy): trang web không được phép tự kêu nếu người dùng chưa bấm gì vào trang — AudioContext tạo ra lúc chưa bấm sẽ bị ngủ đông (state === 'suspended') 
    function unlockAudio() {
        if (!CONFIG.doneSound) return null;

        try {
            // - Chỉ tạo 1 bộ phát âm thanh duy nhất rồi dùng lại mãi (singleton), không tạo mới tràn lan mỗi lần phát
            audioCtx = audioCtx || new AudioContext();

            // - Nếu bộ phát đang ở trạng thái ngủ đông (suspended) thì đánh thức dậy (resume())
            if (audioCtx.state === 'suspended') {
                audioCtx.resume().catch(() => { /* bị chặn autoplay */ });
            }
        } catch (e) {
            log.debug('Không khởi tạo được âm thanh', e);
        }

        return audioCtx;
    }

    // === Tự tổng hợp và phát 2 tiếng chuông "ting–ting" (A5 -> E6) bằng Web Audio API khi chạy xong, không cần file mp3 ===
    // - Hình dung đường đi của âm thanh (như 1 cái đàn mini): [osc: máy phát sóng âm] ──> [gain: nút vặn âm lượng] ──> [ctx.destination: loa máy tính]
    function playDoneSound() {
        const ctx = unlockAudio();
        if (!ctx) return;

        try {
            // - Mỗi nốt: [tần số Hz, thời điểm bắt đầu (giây)]
            // + Phát 2 nốt nối tiếp nhau:
            // - Nốt 1: 880 Hz (nốt La cao — "ting" thấp), bắt đầu ngay lập tức (at = 0s)
            // - Nốt 2: 1318.5 Hz (nốt Mi cao — "ting" cao), bắt đầu sau 0.18 giây
            for (const [freq, at] of [[880, 0], [1318.5, 0.18]]) {
                // - Lấy mốc thời gian chính xác của đồng hồ âm thanh cộng thêm độ trễ at
                const t = ctx.currentTime + at;

                const osc = ctx.createOscillator();
                const gain = ctx.createGain();

                // - Chỉnh cao độ (tần số) của nốt nhạc
                osc.frequency.value = freq;

                // + 3 dòng gain.gain (tạo hình âm lượng kiểu tiếng chuông — vặn to rồi ngân nhỏ dần)
                // - Tại t: âm lượng gần như im lặng (0.0001 — không dùng 0 vì hàm exponentialRampToValueAtTime toán học không nhận số 0)
                gain.gain.setValueAtTime(0.0001, t);
                // - Tại t + 0.02s: vặn nhanh lên 0.3 (30% âm lượng — vừa tai, không giật mình, không bị tiếng "bụp")
                gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
                // - Tại t + 0.45s: nhỏ dần mượt về 0.0001 (ngân tắt như tiếng chuông)
                gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);

                // - Cắm dây nối theo chuỗi: máy tạo nốt nhạc (osc) -> bộ chỉnh âm lượng to/nhỏ (gain) -> loa máy tính (ctx.destination)
                // - Nếu không nối ra ctx.destination thì nốt nhạc chỉ chạy ngầm trong bộ nhớ, loa sẽ không phát ra tiếng
                // - Vì connect(gain) trả về chính gain, nên có thể viết nối đuôi 1 dòng thay cho 2 dòng osc.connect(gain); gain.connect(ctx.destination);
                osc.connect(gain).connect(ctx.destination);

                // - Bật nốt tại t và tắt hẳn sau 0.5 giây để giải phóng tài nguyên
                osc.start(t);
                osc.stop(t + 0.5);
            }
        } catch (e) {
            log.warn('Không phát được âm thanh', e);
        }
    }

    /* ============================================================
     * RUNNER
     * ============================================================ */
    // === Bọc thực thi 1 bước trong quy trình: kiểm tra dừng, cập nhật trạng thái UI và phân loại xử lý lỗi ===
    async function step(name, fn, { critical = false } = {}) {
        checkAbort();

        // - Hiển thị tên bước đang chạy lên ô trạng thái nổi (VD "Chọn cửa hàng…")
        ui.status(`${name}…`);

        log.debug('>>', name);

        try {
            // - Chạy hàm xử lý của bước đó và trả kết quả ra ngoài
            return await fn();
        } catch (e) {
            // - Dừng toàn bộ (throw e): Khi gặp AbortError (user bấm Dừng), StopError (lỗi dừng có chủ đích như giỏ trống), hoặc bước được đánh dấu critical: true (như "Chờ giỏ hàng tải", "Bấm MUA NGAY" — hỏng bước này thì các bước sau vô nghĩa)
            if (e instanceof AbortError || e instanceof StopError || critical) {
                throw e;
            }

            // - Bỏ qua và đi tiếp: Với các bước phụ (critical: false, mặc định) như "Áp mã giảm giá" hay "Chọn phương thức thanh toán", lỡ web đổi DOM gây lỗi vặt ở bước đó thì script chỉ ghi cảnh báo rồi vẫn chạy tiếp các bước còn lại thay vì sập giữa chừng
            log.warn(`Bước "${name}" lỗi, bỏ qua:`, e);
            return null;
        }
    }

    // + rerunRequested: Cờ đánh dấu "vừa có yêu cầu chạy lại (VD vừa đổi sang /cart/payment-info) nhưng run() cũ vẫn chưa kết thúc". Khi run() cũ chạy xong vào finally, thấy rerunRequested === true thì tự đặt lại false và gọi scheduleRun() để chạy tiếp trên trang mới
    let rerunRequested = false;
    let runTimer = null;

    // === Lên lịch gọi run() sau delay ms theo kiểu debounce (gọi nhiều lần liên tiếp thì huỷ lịch cũ, chỉ giữ lịch mới nhất) ===
    // VD: Ở /cart, bấm mua ngay → SPA đổi URL sang /cart/payment-info trong lúc handleCart vừa kết thúc → setInterval gọi scheduleRun(800) → chờ 800ms cho trang thanh toán render rồi mới chạy run() cho payment-info. Nếu trong 800ms đó bạn bấm ⏹ Dừng, stop() gọi clearTimeout(runTimer) nên run() sẽ không chạy nữa
    function scheduleRun(delay = 800) {
        clearTimeout(runTimer);

        runTimer = setTimeout(() => {
            run().catch((e) => log.error('Lỗi ngoài dự kiến', e));
        }, delay);
    }

    // === Là bộ điều phối trung tâm (state machine) của cả script: mỗi lần trang mở hoặc đổi URL, nó kiểm tra xem có đang chạy dở không, chống chạy chồng, chống vòng lặp, gọi đúng luồng xử lý của trang hiện tại, phân loại lỗi và dọn dẹp gọn gàng ===
    async function run() {
        // === Bước 1: Chống chạy song song & khởi tạo phiên ===

        // - currentCtrl đóng vai trò là ổ khoá (lock). Nếu nó khác null nghĩa là đang có một lượt run() chạy dở
        // - Nếu có lời gọi run() chen vào lúc này (VD: SPA vừa đổi URL sang /cart/payment-info), nó không chạy chồng lên nhau mà chỉ bật cờ rerunRequested = true rồi thoát — để lát nữa lượt cũ xong sẽ tự nối tiếp
        if (currentCtrl) {
            rerunRequested = true;
            return;
        }

        const state = State.read();
        if (!state) return;

        const route = getRoute();

        const report = [];

        // - Tạo tín hiệu abort mới (gắn với nút ⏹ Dừng) và đổi nút UI sang trạng thái đang chạy
        currentCtrl = new AbortController();
        ui.setRunning(true);

        // === Bước 2: Chống vòng lặp và rẻ nhánh theo route ===
        try {
            state.visits[route] = (state.visits[route] || 0) + 1;

            // - Chống vòng lặp chuyển trang. Dừng ngay, tránh kẹt vòng lặp vô hạn cart ↔ payment-info
            if (state.visits[route] > CONFIG.maxVisitsPerRoute) {
                throw new StopError('Phát hiện vòng lặp chuyển trang – đã dừng để an toàn.');
            }

            // - Lưu lại bộ đếm mới + làm mới dấu thời gian updatedAt
            State.write(state);

            switch (route) {
                // - Đang ở trang chủ, trang sản phẩm...
                case 'other':
                    // - Nghĩa là vừa mở /cart nhưng bị web đá ngược ra ngoài (thường do chưa đăng nhập)
                    if (state.navigatedToCart) {
                        throw new StopError('Bị chuyển khỏi giỏ hàng (có thể cần đăng nhập).');
                    }

                    // - Chưa từng chuyển sang /cart
                    State.write({ ...state, navigatedToCart: true });

                    ui.status('Đang mở giỏ hàng…');

                    // + Chuyển hướng sang ${location.origin}/cart
                    // - location.assign(url)  => Chuyển sang /cart và giữ lại trang cũ trong lịch sử Back (lỡ muốn quay lại trang sản phẩm vừa xem thì bấm Back được)
                    // - location.href = url   => Hành vi giống hệt location.assign(url)
                    // - location.replace(url) => Chuyển sang /cart nhưng ghi đè mất trang cũ khỏi lịch sử Back → bấm Back không quay lại trang sản phẩm trước đó được, nên không tiện bằng assign
                    location.assign(`${location.origin}/cart`);
                    return;

                case 'cart':
                    // - tick sản phẩm → áp voucher lần 1 → bấm mua ngay
                    await handleCart(report);

                    // - Giữ nguyên và gia hạn TTL cho state để khi sang /cart/payment-info script tự chạy tiếp
                    State.write(State.read() || state);

                    ui.status('Đang chuyển sang trang thanh toán…');
                    return;

                case 'payment':
                    // - Nhận tại cửa hàng → Tỉnh/Quận/Cửa hàng → áp voucher lần 2 → chọn thanh toán có ưu đãi
                    await handlePayment(report);

                    // - Xoá state kết thúc phiên (không bao giờ tự chạy lại nữa)
                    State.clear();

                    ui.status(`✅ Xong – hãy kiểm tra lại & TỰ bấm thanh toán. ${report.join(' · ')}`, 'ok');
                    log.info('Hoàn tất:', report);
                    playDoneSound();
                    return;

                default:
                    throw new StopError(`Không hỗ trợ trang ${location.pathname}.`);
            }
        } catch (e) {
            State.clear();
            if (e instanceof AbortError) {
                ui.status('⏹ Đã dừng.', 'warn');
            } else if (e instanceof StopError) {
                log.warn(e.message);
                ui.status(`⚠️ ${e.message}`, 'warn');
            } else {
                log.error(e);
                ui.status(`❌ Lỗi: ${e && e.message ? e.message : e}`, 'error');
            }
        } finally {
            // - Mở khoá và trả lại nút UI về lại ⚡ Auto Thanh Toán
            currentCtrl = null;
            ui.setRunning(false);

            // - Nếu trong lúc lượt run() này đang chạy mà SPA đã đổi sang trang mới (rerunRequested === true), và State.read() vẫn còn (chưa bị stop() hay catch xoá mất) → tự động gọi scheduleRun() để chạy tiếp lượt cho trang mới!
            if (rerunRequested) {
                rerunRequested = false;
                if (State.read()) {
                    scheduleRun();
                }
            }
        }
    }

    // === Khởi động một phiên auto mới: ghi state ban đầu vào sessionStorage rồi kích hoạt run() ngay lập tức ===
    function start() {
        // - Đang chạy dở rồi thì bỏ qua (tránh bấm đúp chạy song song)
        if (currentCtrl) return;

        unlockAudio();

        State.write({
            startedAt: Date.now(),
            visits: {},
            navigatedToCart: false
        });

        scheduleRun(0);
    }

    // === Dừng khẩn cấp phiên auto: huỷ lịch hẹn giờ, xoá sạch state trong sessionStorage và ngắt run() đang chạy (nếu có) ===
    function stop() {
        clearTimeout(runTimer);

        State.clear();

        if (currentCtrl) {
            currentCtrl.abort();
        }
        else {
            ui.status('⏹ Đã dừng.', 'warn');
        }
    }

    /* ============================================================
     * GIAO DIỆN (chỉ dùng textContent, không innerHTML)
     * ============================================================ */

    // === ui là module giao diện nổi ở góc dưới bên phải màn hình, gồm 2 thành phần xếp dọc: hộp thông báo trạng thái (statusEl) ở trên và nút bấm (btn) ở dưới ===
    // - Viết theo mẫu IIFE + Closure ((() => { ... })()): hàm tự chạy 1 lần, giấu kín các biến nội bộ (root, btn, statusEl, running, COLORS, render) ở bên trong và chỉ lộ ra ngoài đúng 4 hàm công khai: contains, ensure, setRunning, status 
    // - Chỉ dùng createElement + textContent (không dùng innerHTML): an toàn tuyệt đối trước XSS và không bị chặn bởi chính sách bảo mật CSP/Trusted Types của trang web
    const ui = (() => {
        // - root: thẻ <div id="cps-auto-root"> bọc ngoài cùng
        let root = null;
        // - btn: nút bấm chính
        let btn = null;
        // - statusEl: hộp nền trắng hiện tiến độ/kết quả/lỗi (mặc định display: none)
        let statusEl = null;
        // - running: cờ true/false cho biết script đang chạy hay đang nghỉ
        let running = false;

        // - COLORS: bảng màu chữ cho 4 cấp độ thông báo (info xám đậm, ok xanh lá, warn cam, error đỏ)
        const COLORS = { info: '#333', ok: '#0a7d32', warn: '#a15c00', error: '#c00' };

        function render() {
            if (!btn) return;
            btn.textContent = running ? '⏹ Dừng' : '⚡ Auto Thanh Toán';
            btn.style.backgroundColor = running ? '#555' : '#d70018';
        }

        return {
            // - Kiểm tra el nằm bên trong widget của script
            // - Dùng ở khắp nơi để script tự bỏ qua chính giao diện của mình, không quét hay click nhầm chữ trên ô trạng thái
            // - ui.contains(el) để toàn bộ script không bao giờ đụng nhầm vào chính giao diện của mình
            contains: (el) => !!root && !!el && root.contains(el),
            ensure() {
                // - Nếu root đã có và vẫn đang gắn trên DOM thì thôi. Nếu trang Nuxt/Vue re-render làm mất root (isConnected === false) thì tự tạo gắn lại
                if (root && root.isConnected) return;

                if (!document.body) return;

                // - Tạo root
                root = document.createElement('div');
                root.id = 'cps-auto-root';
                Object.assign(root.style, {
                    position: 'fixed', bottom: '20px', right: '20px', zIndex: '2147483647',
                    display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px',
                    maxWidth: '340px', fontFamily: 'system-ui, sans-serif', fontSize: '13px',
                });

                // - Tạo statusEl
                statusEl = document.createElement('div');
                Object.assign(statusEl.style, {
                    display: 'none', background: '#fff', borderRadius: '8px', padding: '8px 10px',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.2)', lineHeight: '1.4',
                });

                // - Tạo btn
                btn = document.createElement('button');
                btn.type = 'button';
                Object.assign(btn.style, {
                    padding: '10px 16px', color: '#fff', border: 'none', borderRadius: '8px',
                    fontWeight: 'bold', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
                });
                btn.addEventListener('click', (ev) => {
                    ev.preventDefault();
                    ev.stopPropagation();
                    running ? stop() : start();
                });
                // - Gắn cùng lúc 2 thẻ con vào bên trong khung bọc root theo đúng thứ tự: statusEl ở trên, btn ở dưới
                root.append(statusEl, btn);
                document.body.appendChild(root);
                render();
            },
            setRunning(v) {
                running = v;
                // - Gọi render() cập nhật giao diện nút ngay lập tức (được run() gọi true lúc bắt đầu và false trong finally lúc kết thúc)
                render();
            },
            status(msg, level = 'info') {
                // - Gọi this.ensure() trước để chắc chắn hộp statusEl đã tồn tại
                this.ensure();

                if (!statusEl) return;

                statusEl.textContent = msg;
                statusEl.style.color = COLORS[level] || COLORS.info;
                statusEl.style.display = msg ? 'block' : 'none';
            },
        };
    })();

    /* ============================================================
     * KHỞI ĐỘNG
     * ============================================================ */
    // Nuxt/Vue chuyển trang không reload => theo dõi pathname.

    // === Đoạn này là phần khởi động & bám theo quá trình chuyển trang, xử lý trọn cả 2 kiểu chuyển trang của web hiện đại (SPA không reload và full reload) ===
    let lastPath = location.pathname;

    // === Khối xử lý khi chuyển trang không reload (SPA) ===
    setInterval(() => {
        try {
            // + 1): Kiểm tra xem nút nổi của script có bị Vue/Nuxt render lại làm mất không → nếu mất thì tự gắn lại ngay
            ui.ensure();

            // + 2): Bắt sự kiện đổi URL
            // - Ví dụ từ /cart bấm mua ngay chuyển mượt sang /cart/payment-info mà trình duyệt không tải lại trang
            if (location.pathname !== lastPath) {
                lastPath = location.pathname;

                if (State.read()) {
                    // - run() cũ vẫn chưa kết thúc
                    if (currentCtrl) {
                        rerunRequested = true;
                    }
                    // - run() cũ đã xong
                    else {
                        scheduleRun();
                    }
                }
            }
        } catch (e) {
            log.error('Watcher lỗi', e);
        }
    }, 500);

    // === Khối xử lý khi trang mới mở hoặc Full Reload ===
    ui.ensure();
    // - Nếu trang vừa tải lại hoàn toàn (VD location.assign('/cart') hoặc /cart → /cart/payment-info bị reload thật), đọc sessionStorage thấy vẫn đang chạy dở → chờ 1.2 giây cho trang ổn định rồi tự động chạy tiếp phần còn lại!
    if (State.read()) {
        scheduleRun(1200);
    }
})();