// Harbor Sub-View — Kế hoạch làm Kênh YouTube Giấu Mặt Hoạt Hình Sinh Tồn 2D (One Year Inside Playbook)
import { icon } from '../icons.js?v=8';
import { esc, toast } from '../store.js';

const STORAGE_NOTES_KEY = 'fuxread.yt.survival_plan.v1';
const STORAGE_CHECK_KEY = 'fuxread.yt.survival_checks.v1';

const SURVIVAL_NICHES = [
  {
    id: 'ikea',
    place: 'IKEA After Closing',
    badge: 'Cozy + Mê cung',
    partTitle: 'Trapped In IKEA After Closing — The Aisles Moved Every Night (Part 1)',
    fullTitle: 'Trapped In IKEA After Closing 1 Year (Full Story)',
    thumbHook: '1 YEAR · NO EXIT',
    twist: 'Sống trong khu trưng bày phòng ngủ ấm cúng, nhưng mỗi đêm 00:00 sơ đồ lối đi tự đổi vị trí và có tiếng loa gọi tên khách hàng cũ.',
    factoryIdea: '2D survival storytelling video in English: Trapped inside a giant IKEA store after closing for 1 year. Day 1 building a cozy secret base inside a display bedroom with snacks and flashlight, Day 18 realizing the store map shifts every midnight, Day 41 hearing footsteps and an eerie intercom announcement calling my name.',
  },
  {
    id: 'costco',
    place: 'Costco Mega Warehouse',
    badge: 'Sinh tồn kho hàng',
    partTitle: 'Locked Inside Costco Alone. Day 1 Was Paradise Until The Lights Died (Part 1)',
    fullTitle: 'Trapped In Costco Warehouse 1 Year (Full Story)',
    thumbHook: 'DAY 1 → DAY 365',
    twist: 'Dựng căn cứ trên nóc kệ pallet cao 10m với đồ ăn đủ sống 5 năm, nhưng tủ đông công nghiệp bị mở từ bên trong lúc 3 giờ sáng.',
    factoryIdea: '2D animated survival story in English: Trapped inside a massive Costco warehouse for 1 year. Building a hidden fort on top of the high storage racks with unlimited snacks, then discovering the walk-in freezer door opening from the inside at 3 AM and strange rules taped to the manager office.',
  },
  {
    id: 'cruise',
    place: 'Empty Cruise Ship',
    badge: 'Đại dương + Bí ẩn',
    partTitle: 'I Woke Up Alone On A 15-Deck Cruise Ship In The Middle Of Nowhere (Part 1)',
    fullTitle: 'Trapped On An Empty Cruise Ship 1 Year (Full Story)',
    thumbHook: '1 YEAR AT SEA',
    twist: 'Một mình trên du thuyền 15 tầng đầy buffet và phòng VIP trôi giữa biển, nhưng radar phát hiện một con tàu giống hệt đang bám theo sau.',
    factoryIdea: '2D survival animation story in English: Waking up completely alone on a 15-deck luxury cruise ship drifting in the ocean for 1 year. Surviving off buffet kitchens and cabin supplies, then hearing knocking from the locked engine room and receiving a radio transmission from someone claiming to be on Deck 0.',
  },
  {
    id: 'airport',
    place: 'Abandoned Airport',
    badge: 'Bối cảnh toàn cầu',
    partTitle: 'The Airport Locked Down Overnight. Gate B12 Kept Boarding (Part 1)',
    fullTitle: 'Trapped In An Empty Airport 1 Year (Full Story)',
    thumbHook: 'GATE B12 · DAY 41',
    twist: 'Sống trong phòng chờ thương gia & cửa hàng miễn thuế, nhưng đúng 2:00 AM bảng điện tử vẫn gọi hành khách lên chuyến bay không tồn tại.',
    factoryIdea: '2D survival storytelling in English: Trapped inside an empty international airport terminal for 1 year. Camping inside the VIP lounge with duty-free snacks, then noticing Gate B12 lights turning on every night at 2 AM with a plane landing with no pilot inside.',
  },
  {
    id: 'mall',
    place: 'Abandoned Mega Mall',
    badge: 'Hoài niệm + Rùng rợn',
    partTitle: 'Trapped In A 90s Shopping Mall — The Mannequins Move When Power Flickers (Part 1)',
    fullTitle: 'Trapped In An Abandoned Mall 1 Year (Full Story)',
    thumbHook: 'DON\'T BLINK',
    twist: 'Biến khu trò chơi arcade & food court thành nhà ở, nhưng số lượng ma-nơ-canh tăng thêm 1 mỗi tuần.',
    factoryIdea: '2D survival story in English: Trapped in a massive 90s shopping mall for 1 year. Living in the arcade and food court with emergency generators, until the mannequins slowly change positions every time the fluorescent lights flicker.',
  },
  {
    id: 'subway',
    place: 'Underground Subway Station',
    badge: 'Tàu ngầm kỳ bí',
    partTitle: 'I Missed The Last Train And Got Sealed Underground For A Year (Part 1)',
    fullTitle: 'Trapped In A Subway Station 1 Year (Full Story)',
    thumbHook: 'TRAIN #0 · 2:17 AM',
    twist: 'Sống bằng máy bán hàng tự động và phòng điều độ dưới lòng đất; mỗi đêm có chuyến tàu không số dừng đúng 30 giây mời lên.',
    factoryIdea: '2D animated survival story in English: Sealed inside an underground subway station for 1 year after missing the last train. Surviving on vending machines and control-room supplies while an unscheduled Train #0 arrives at 2:17 AM every night with its doors wide open.',
  },
  {
    id: 'museum',
    place: 'Natural History Museum',
    badge: 'Lịch sử + Quy tắc',
    partTitle: 'Locked Inside The Museum After Dark — The Guard Left 5 Rules (Part 1)',
    fullTitle: 'Trapped In A Museum 1 Year (Full Story)',
    thumbHook: '5 RULES TO LIVE',
    twist: 'Nhặt được sổ tay 5 quy tắc sinh tồn của bảo vệ cũ; phòng Ai Cập cổ đại phát ra tiếng gõ mỗi khi trời mưa.',
    factoryIdea: '2D survival story in English: Trapped inside a Natural History Museum for 1 year. Finding the night guard notebook with 5 strict survival rules, camping behind the cafeteria counter, and hearing whispers coming from the locked ancient wing whenever it rains.',
  },
  {
    id: 'arctic',
    place: 'Polar Research Station',
    badge: 'Bão tuyết + Radio',
    partTitle: 'The Rescue Chopper Never Came. Day 200 On The Ice Station (Part 1)',
    fullTitle: 'Trapped In An Arctic Station 1 Year (Full Story)',
    thumbHook: 'DAY 200 · -50°C',
    twist: 'Cơn bão tuyết cô lập trạm nghiên cứu Bắc Cực; ngày thứ 200 máy bộ đàm bắt được giọng người thân đang đi bộ ngoài trời -50°C.',
    factoryIdea: '2D survival storytelling in English: Stranded alone in an Arctic research station for 1 year during a nonstop blizzard. Managing food rations and diesel heating, then hearing a familiar voice on the shortwave radio claiming to be standing right outside the airlock door.',
  },
  {
    id: 'hotel',
    place: 'Grand Ghost Hotel',
    badge: 'Tầng 13 bí mật',
    partTitle: 'Checked Into Floor 12. The Elevator Only Goes To Floor 13 Now (Part 1)',
    fullTitle: 'Trapped In An Empty Luxury Hotel 1 Year (Full Story)',
    thumbHook: 'FLOOR 13 · LOCKED',
    twist: 'Sống trong phòng Penthouse sang trọng nhưng mỗi sáng có khay bữa sáng mới đặt trước cửa kèm mẩu giấy ghi số ngày.',
    factoryIdea: '2D animated survival story in English: Trapped inside an empty luxury hotel for 1 year. Living in the penthouse suite with backup power, until fresh breakfast trays start appearing outside the door every morning with handwritten day counts.',
  },
  {
    id: 'bunker',
    place: 'Underground Nuclear Bunker',
    badge: 'Sinh tồn hầm ngầm',
    partTitle: 'The Bunker Sealed For 365 Days — Someone Else Is On Camera 4 (Part 1)',
    fullTitle: 'Trapped In A Bunker 1 Year (Full Story)',
    thumbHook: 'CAMERA 4 · DAY 90',
    twist: 'Hầm trú ẩn tự động khóa 365 ngày với kho đồ hộp & vườn thủy canh, nhưng camera số 4 hiện dấu chân mới trong hành lang khóa kín.',
    factoryIdea: '2D survival story in English: Sealed inside an automated underground nuclear bunker for 1 year with canned food and hydroponic plants. Everything feels cozy and safe until Camera 4 shows fresh footprints inside a sealed corridor.',
  },
];

const PROMPTS = [
  {
    id: 'char_sheet',
    title: '1. Prompt khóa Character Sheet (Nhân vật 2D Chibi đồng nhất 100%)',
    tag: 'Dùng 1 lần cho cả kênh',
    tool: 'Nano Banana / Kling AI / Midjourney / Flux',
    text: `Character design reference sheet of a cute 2D cartoon young survivor character in bold thick black outlines and clean flat cel-shading, simple round white face with expressive dark eyes, wearing a mustard-yellow knit beanie, oversized dark gray hoodie, dark joggers, and sneakers, holding a small glowing flashlight. Show 6 consistent poses on a clean neutral background: front view, side profile, scared expression sweating drop, curious holding flashlight, sitting cross-legged eating snacks, running away. Cozy yet slightly eerie indie webcomic 2D illustration style, consistent proportions, NO 3D, NO photorealism, NO text.`,
  },
  {
    id: 'script_en',
    title: '2. Prompt viết Kịch bản Tiếng Anh chuẩn giữ chân (10–15 phút / Part)',
    tag: 'Hook 30s + Mốc ngày + Cliffhanger',
    tool: 'Claude / ChatGPT / Gemini',
    text: `Act as a viral faceless YouTube survival storyteller (style of "One Year Inside").
Write a gripping 1,800-word first-person English script for Part 1: "[ĐIỀN BỐI CẢNH, VD: Trapped In IKEA After Closing For 1 Year]".

STRICT STRUCTURE:
1. Cold Open Hook (0:00–0:35): Start right in the middle of a tense moment on Day 41, then rewind to Day 1.
2. Cozy Survival Phase (Day 1 – Day 15): Detail building a secret base, collecting food/water, lights, routines, small comforts (make it feel cozy & immersive for binge-watchers).
3. First Weird Sign (Day 16 – Day 35): Introduce subtle eerie rules, strange sounds, intercom/radio clues, or things moving overnight.
4. Escalation & Cliffhanger (Day 36 – Day 60): A chilling discovery that forces the protagonist to make a desperate choice, ending on a sharp cliffhanger for Part 2.

OUTPUT FORMAT:
Break the story into 35–45 numbered scenes. For EACH scene provide:
- [DAY / TIMESTAMP]
- [VOICEOVER] (natural conversational American English, short punchy sentences, subtle pauses)
- [VISUAL PROMPT] (2D thick-outline cartoon scene featuring our yellow-beanie gray-hoodie survivor)
- [SFX / AMBIENCE] (e.g., humming fluorescent lights, distant footsteps, radio static, rain on roof)`,
  },
  {
    id: 'scene_img',
    title: '3. Prompt vẽ từng phân cảnh 16:9 đồng nhất nhân vật (Cozy + Eerie)',
    tag: 'Ảnh tĩnh + Ken Burns Zoom/Pan',
    tool: 'Kling AI / Nano Banana / Flux (kèm ảnh Character Sheet)',
    text: `2D cartoon illustration in thick black outlines and moody flat cel-shading, matching the exact character from the reference sheet (round white face, mustard-yellow knit beanie, dark gray hoodie). Scene: [MÔ TẢ CẢNH, VD: The survivor sitting cross-legged inside a cozy blanket fort built between towering supermarket shelves stocked with snacks and water bottles, holding a warm glowing lantern while dark shadows stretch down the empty aisle behind them]. Warm cozy amber light inside the fort contrasting with cold dark eerie blue shadows outside. Aspect ratio 16:9, clean composition, cinematic indie animation frame, no text, no watermark.`,
  },
  {
    id: 'thumbnail',
    title: '4. Prompt tạo Thumbnail chuẩn CTR cao (Công thức One Year Inside)',
    tag: '1280×720 · Tương phản mạnh',
    tool: 'Tạo nền bằng AI + ghép chữ dày bằng Canva/Photoshop',
    text: `YouTube thumbnail illustration 16:9, bold thick black outline 2D cartoon style matching the yellow-beanie gray-hoodie character. Close-up dramatic composition: on the right side, the character looks terrified with a sweat drop, shining a bright flashlight beam toward a shadowy doorway on the left where a mysterious silhouette peeks through glass. High contrast warm lantern glow vs dark ominous corridor, ultra-readable silhouette even on mobile screens, leave clean dark space on the top-left corner for giant bold white and yellow text ("1 YEAR" or "DAY 41"). No text rendered in image.`,
  },
];

const CHECKLIST_ITEMS = [
  { id: 'c1', phase: 'Chuẩn bị kênh', text: 'Tạo kênh YouTube đặt ngôn ngữ/quốc gia mục tiêu Tiếng Anh (US/Global) để nhận RPM cao ($4–$10+).' },
  { id: 'c2', phase: 'Nhận diện', text: 'Khóa 1 Character Sheet nhân vật 2D Chibi độc quyền (mũ + áo đặc trưng) để dùng xuyên suốt toàn bộ video & avatar kênh.' },
  { id: 'c3', phase: 'Kịch bản', text: 'Lên khung Season 1 gồm 3–4 tập lẻ (Part 1 → Part 4, mỗi tập 10–15 phút) chung 1 bối cảnh có cốt truyện nối tiếp.' },
  { id: 'c4', phase: 'Âm thanh', text: 'Dùng giọng đọc tiếng Anh tự nhiên (ElevenLabs / Edge TTS chất lượng cao) + chèn nền Sound Design (đèn rè, bước chân, mưa, radio nhiễu).' },
  { id: 'c5', phase: 'Hình ảnh', text: 'Đổi cảnh mỗi 8–15 giây kết hợp chuyển động nhẹ (zoom/pan, rung màn hình, chớp đèn, chữ mốc ngày DAY 1 / DAY 41) để giữ retention.' },
  { id: 'c6', phase: 'Thumbnail', text: 'Áp dụng công thức chữ lớn góc trái (1 YEAR / DAY 41 / LOCK THEM IN) + nhân vật biểu cảm mạnh + ánh sáng tương phản.' },
  { id: 'c7', phase: 'Đòn bẩy View', text: 'Sau khi đủ 3–4 Part, ghép thành 1 video "Full Story" dài 45–60 phút (thêm intro nối mạch + màn hình đen chuyển chương) để ăn đề xuất binge-watch.' },
  { id: 'c8', phase: 'Chính sách BKT', text: 'Đảm bảo mỗi tập có kịch bản gốc có nút thắt riêng, âm thanh tự phối và biên tập rõ ràng — tránh lặp ảnh/nhịp máy móc để qua duyệt BKT 100%.' },
  { id: 'c9', phase: 'Kiếm tiền', text: 'Bật quảng cáo giữa video (Mid-roll Ads) cho bản Full Story 45–60p, gắn End Screen nối sang Season 2 (Part 1).' },
  { id: 'c10', phase: 'Mở rộng', text: 'Cắt 2–3 đoạn cao trào 45 giây làm YouTube Shorts & TikTok dẫn link về bản Full Story.' },
];

function loadNotes() {
  try {
    const raw = localStorage.getItem(STORAGE_NOTES_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    channelName: '',
    characterDesc: 'Nhân vật 2D Chibi nét dày: mũ len cam/vàng, áo hoodie xám, cầm đèn pin nhỏ',
    season1Theme: 'Trapped In IKEA After Closing 1 Year',
    schedule: '2 tập lẻ (12–15p) / tuần → Tuần 2 gộp 1 bản Full Story (48–55p)',
    notes: '',
  };
}

function saveNotes(data) {
  try {
    localStorage.setItem(STORAGE_NOTES_KEY, JSON.stringify(data));
  } catch {}
}

function loadChecks() {
  try {
    const raw = localStorage.getItem(STORAGE_CHECK_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {};
}

function saveChecks(data) {
  try {
    localStorage.setItem(STORAGE_CHECK_KEY, JSON.stringify(data));
  } catch {}
}

export function renderSurvivalPlaybookTab(stage, ctx) {
  const notes = loadNotes();
  const checks = loadChecks();
  const doneCount = CHECKLIST_ITEMS.filter((x) => checks[x.id]).length;
  const pct = Math.round((doneCount / CHECKLIST_ITEMS.length) * 100);

  const copy = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  const sendToFactory = (ideaText, label) => {
    if (ctx?.factoryFormState) {
      ctx.factoryFormState.idea = ideaText;
      ctx.factoryFormState.format = 'video_16x9';
      ctx.factoryFormState.voice = 'en-US-AndrewNeural';
    }
    toast(`Đã đẩy ý tưởng "${label}" sang Xưởng Video AI (16:9)!`, 'success');
    if (ctx?.switchTab) ctx.switchTab('factory');
  };

  stage.innerHTML = `
    <!-- Hero Case Study -->
    <div class="hb-card" style="margin-bottom:16px;border-color:color-mix(in srgb, var(--accent) 45%, var(--border))">
      <div class="hb-card-head" style="align-items:flex-start;gap:12px">
        <div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
            <span class="hb-pill blue">Kế hoạch Kênh Giấu Mặt (Faceless)</span>
            <span class="hb-pill green">Thị trường US / English · RPM cao</span>
            <span class="hb-pill amber">Case study: @OneYearInside</span>
          </div>
          <h2 class="hb-card-title" style="font-size:17px">Mô hình Hoạt Hình Sinh Tồn 2D — "Trapped 1 Year Inside..."</h2>
          <p class="hb-card-desc" style="margin-top:4px">
            Lưu sẵn toàn bộ công thức nổ view, 10 bối cảnh thay thế Walmart ít cạnh tranh, bộ 4 prompt sản xuất copy 1-click và checklist bật kiếm tiền YouTube để bạn đọc và triển khai từng bước.
          </p>
        </div>
        <button type="button" class="hb-btn primary sm" id="spGoFactoryTop">
          ${icon('sparkles', 14)}<span>Mở Xưởng Video AI</span>
        </button>
      </div>

      <div class="hb-kpi-grid" style="margin-top:14px">
        <div class="hb-kpi">
          <div class="hb-kpi-label">Video nổ nhất (Full Story 48:48)</div>
          <div class="hb-kpi-val" style="color:var(--accent)">5,8 triệu</div>
          <div class="hb-kpi-sub">Chỉ sau 1 tháng đăng tải</div>
        </div>
        <div class="hb-kpi">
          <div class="hb-kpi-label">Tuổi kênh mẫu</div>
          <div class="hb-kpi-val">2 tháng</div>
          <div class="hb-kpi-sub">48.3K sub · 6,8 triệu view / 6 video</div>
        </div>
        <div class="hb-kpi">
          <div class="hb-kpi-label">Đòn bẩy gộp video</div>
          <div class="hb-kpi-val" style="color:var(--green)">84x view</div>
          <div class="hb-kpi-sub">Bản lẻ 10p (69K) → Full Story 48p (5.8M)</div>
        </div>
        <div class="hb-kpi">
          <div class="hb-kpi-label">Tiến độ triển khai của bạn</div>
          <div class="hb-kpi-val">${doneCount}/${CHECKLIST_ITEMS.length}</div>
          <div class="hb-kpi-sub">${pct}% checklist hoàn thành</div>
        </div>
      </div>
    </div>

    <!-- 4 Đòn bẩy cốt lõi -->
    <div class="hb-sec-head" style="margin-top:4px">
      <h2 class="hb-sec-title">1. Giải mã 4 đòn bẩy khiến mô hình này kiếm tiền cực mạnh</h2>
    </div>
    <div class="hb-grid-2" style="margin-bottom:18px">
      <div class="hb-card">
        <h3 class="hb-card-title" style="font-size:14px">① Cozy Survival + Eerie Mystery (Gây nghiện xem đêm)</h3>
        <p style="font-size:13px;color:var(--text-secondary);line-height:1.65;margin:6px 0 0">
          Kết hợp cảm giác <b>ấm cúng</b> (dựng lều, gom đồ ăn vặt, sống một mình trong siêu thị tắt đèn) với yếu tố <b>bí ẩn rùng rợn nhẹ</b> (quy tắc lạ, tiếng động 3h sáng, người mất tích gọi qua radio). Khán giả Mỹ rất thích bật nghe trước khi ngủ → Watch Time cao vọt.
        </p>
      </div>
      <div class="hb-card">
        <h3 class="hb-card-title" style="font-size:14px">② Nhân vật 2D Chibi nét dày (Rẻ &amp; Nhanh gấp 10x)</h3>
        <p style="font-size:13px;color:var(--text-secondary);line-height:1.65;margin:6px 0 0">
          Không cần làm hoạt hình 24fps tốn kém. Chỉ cần khóa cố định <b>1 nhân vật Chibi nét đen dày</b> (mũ len + áo hoodie nhận diện) rồi ghép ảnh tĩnh 2D + hiệu ứng <b>Ken Burns (zoom/pan nhẹ), chớp đèn pin, đổi biểu cảm</b> mỗi 8–15 giây.
        </p>
      </div>
      <div class="hb-card">
        <h3 class="hb-card-title" style="font-size:14px">③ Chiến lược "Tập lẻ 10–15p → Gộp Full Story 45–60p"</h3>
        <p style="font-size:13px;color:var(--text-secondary);line-height:1.65;margin:6px 0 0">
          Đăng 3–4 tập lẻ (<code>Part 1</code>, <code>Part 2</code>, <code>Part 3</code>) để kéo sub và giữ nhịp thuật toán, sau đó ghép lại thành 1 video <b>Full Story 45–60 phút</b> để ăn quảng cáo giữa video (Mid-roll Ads) và tệp người xem cày dài tập.
        </p>
      </div>
      <div class="hb-card">
        <h3 class="hb-card-title" style="font-size:14px">④ Công thức Thumbnail + Tiêu đề kích CTR</h3>
        <p style="font-size:13px;color:var(--text-secondary);line-height:1.65;margin:6px 0 0">
          Góc trái trên luôn ghim móc thời gian/cảnh báo chữ to trắng viền đen + nhấn vàng: <code>1 YEAR</code>, <code>DAY 41 · SHE'S BACK</code>, <code>LOCK THEM IN</code>, <code>DAY 200</code>. Ánh đèn pin ấm nổi bật giữa hành lang tối om.
        </p>
      </div>
    </div>

    <!-- Sổ ý tưởng riêng của bạn -->
    <div class="hb-card" style="margin-bottom:18px">
      <div class="hb-card-head">
        <div>
          <h3 class="hb-card-title">2. Sổ Kế Hoạch Kênh Riêng Của Bạn (Tự lưu trên trình duyệt)</h3>
          <p class="hb-card-desc">Ghi lại tên kênh, tạo hình nhân vật và bối cảnh Season 1 bạn chọn để triển khai bất cứ lúc nào.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="hb-btn sm" id="spSaveNotes">${icon('checkCircle', 13)}<span>Lưu ghi chú</span></button>
          <button type="button" class="hb-btn sm primary" id="spSendCustomIdea">${icon('sparkles', 13)}<span>Đẩy Season 1 sang Xưởng Video AI</span></button>
        </div>
      </div>
      <div class="hb-grid-2" style="margin-top:10px">
        <div class="hb-field">
          <label>Tên kênh dự kiến (Tiếng Anh ngắn, dễ nhớ)</label>
          <input class="hb-input" id="spChName" value="${esc(notes.channelName || '')}" placeholder="VD: 365 Nights Inside, Locked After Dark, Alone For A Year...">
        </div>
        <div class="hb-field">
          <label>Bối cảnh Season 1 (3–4 Part + Full Story)</label>
          <input class="hb-input" id="spS1" value="${esc(notes.season1Theme || '')}" placeholder="VD: Trapped In IKEA After Closing 1 Year">
        </div>
      </div>
      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Đặc điểm nhận diện nhân vật (Character Lock)</label>
          <input class="hb-input" id="spChar" value="${esc(notes.characterDesc || '')}" placeholder="Mũ, màu áo, phụ kiện đặc trưng...">
        </div>
        <div class="hb-field">
          <label>Lịch đăng dự kiến</label>
          <input class="hb-input" id="spSched" value="${esc(notes.schedule || '')}" placeholder="VD: 2 tập lẻ/tuần + 1 Full Story/2 tuần">
        </div>
      </div>
      <div class="hb-field" style="margin-bottom:0">
        <label>Ghi chú triển khai / Ý tưởng cốt truyện riêng</label>
        <textarea class="hb-textarea" id="spMemo" rows="3" placeholder="Ghi lại ý tưởng twist, giọng đọc ElevenLabs yêu thích, link nguồn SFX...">${esc(notes.notes || '')}</textarea>
      </div>
    </div>

    <!-- 10 Ngách Bối Cảnh thay thế Walmart -->
    <div class="hb-sec-head">
      <h2 class="hb-sec-title">3. 10 Ngách Bối Cảnh RPM Cao thay thế Walmart (Ít cạnh tranh)</h2>
      <span style="font-size:12px;color:var(--text-muted)">Bấm "Đẩy sang Xưởng AI" để dựng thử ngay 16:9</span>
    </div>
    <div class="hb-grid-2" style="margin-bottom:18px">
      ${SURVIVAL_NICHES.map((n, idx) => `
        <div class="hb-card" style="display:flex;flex-direction:column;justify-content:space-between;gap:10px">
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
              <span style="font-weight:700;font-size:14px">${idx + 1}. ${esc(n.place)}</span>
              <span class="hb-pill blue">${esc(n.badge)}</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">
              <b>Part 1:</b> <span style="color:var(--text-primary)">${esc(n.partTitle)}</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">
              <b>Full Story:</b> <span style="color:var(--accent)">${esc(n.fullTitle)}</span> · <b>Thumb:</b> <code>${esc(n.thumbHook)}</code>
            </div>
            <p style="font-size:12.5px;color:var(--text-secondary);line-height:1.55;margin:0">${esc(n.twist)}</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border)">
            <button type="button" class="hb-btn sm" data-sp-pick="${esc(n.id)}">Chọn làm Season 1</button>
            <button type="button" class="hb-btn sm" data-sp-copy-niche="${esc(n.id)}">${icon('copy', 13)}<span>Copy</span></button>
            <button type="button" class="hb-btn sm primary" data-sp-factory="${esc(n.id)}">${icon('sparkles', 13)}<span>Đẩy sang Xưởng AI</span></button>
          </div>
        </div>
      `).join('')}
    </div>

    <!-- Bộ 4 Prompt Chuẩn Copy 1-Click -->
    <div class="hb-sec-head">
      <h2 class="hb-sec-title">4. Bộ 4 Prompt Chuẩn Sản Xuất (Copy 1-Click)</h2>
    </div>
    <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:18px">
      ${PROMPTS.map((p) => `
        <div class="hb-card">
          <div class="hb-card-head" style="margin-bottom:8px">
            <div>
              <h3 class="hb-card-title" style="font-size:14px">${esc(p.title)}</h3>
              <p class="hb-card-desc">${esc(p.tag)} · Công cụ gợi ý: <b>${esc(p.tool)}</b></p>
            </div>
            <button type="button" class="hb-btn sm primary" data-sp-copy-prompt="${esc(p.id)}">
              ${icon('copy', 13)}<span>Sao chép Prompt</span>
            </button>
          </div>
          <pre style="margin:0;padding:10px 12px;background:var(--bg-subtle, rgba(0,0,0,0.22));border:1px solid var(--border);border-radius:8px;font-family:var(--font-mono);font-size:12px;line-height:1.6;white-space:pre-wrap;color:var(--text-secondary);overflow-x:auto">${esc(p.text)}</pre>
        </div>
      `).join('')}
    </div>

    <!-- Checklist Triển Khai & BKT -->
    <div class="hb-card">
      <div class="hb-card-head" style="margin-bottom:10px">
        <div>
          <h3 class="hb-card-title">5. Checklist Triển Khai &amp; Bật Kiếm Tiền YouTube (BKT) An Toàn</h3>
          <p class="hb-card-desc">Đánh dấu từng bước khi bạn bắt đầu làm kênh — tiến độ tự lưu tự động (${doneCount}/${CHECKLIST_ITEMS.length} — ${pct}%).</p>
        </div>
        <button type="button" class="hb-btn sm" id="spResetChecks">Đặt lại checklist</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${CHECKLIST_ITEMS.map((item) => {
          const checked = Boolean(checks[item.id]);
          return `
            <label style="display:flex;align-items:flex-start;gap:10px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;cursor:pointer;background:${checked ? 'color-mix(in srgb, var(--green) 8%, transparent)' : 'transparent'}">
              <input type="checkbox" data-sp-chk="${esc(item.id)}" ${checked ? 'checked' : ''} style="margin-top:3px;accent-color:var(--accent)">
              <div style="flex:1;font-size:13px;line-height:1.5;${checked ? 'text-decoration:line-through;color:var(--text-muted)' : 'color:var(--text-primary)'}">
                <span class="hb-pill" style="margin-right:6px;font-size:11px">${esc(item.phase)}</span>
                ${esc(item.text)}
              </div>
            </label>
          `;
        }).join('')}
      </div>
    </div>
  `;

  // Wire events
  const readFormNotes = () => ({
    channelName: stage.querySelector('#spChName')?.value?.trim() || '',
    season1Theme: stage.querySelector('#spS1')?.value?.trim() || '',
    characterDesc: stage.querySelector('#spChar')?.value?.trim() || '',
    schedule: stage.querySelector('#spSched')?.value?.trim() || '',
    notes: stage.querySelector('#spMemo')?.value || '',
  });

  ['#spChName', '#spS1', '#spChar', '#spSched', '#spMemo'].forEach((sel) => {
    const el = stage.querySelector(sel);
    if (el) el.addEventListener('change', () => saveNotes(readFormNotes()));
  });

  stage.querySelector('#spSaveNotes').onclick = () => {
    saveNotes(readFormNotes());
    toast('Đã lưu kế hoạch kênh vào máy!', 'success');
  };

  stage.querySelector('#spGoFactoryTop').onclick = () => {
    if (ctx?.switchTab) ctx.switchTab('factory');
  };

  stage.querySelector('#spSendCustomIdea').onclick = () => {
    const cur = readFormNotes();
    saveNotes(cur);
    const theme = cur.season1Theme || 'Trapped In IKEA After Closing 1 Year';
    const idea = `2D survival storytelling video in English: ${theme}. Main character: ${cur.characterDesc || '2D chibi survivor in yellow beanie and gray hoodie'}. Start with Day 41 cliffhanger hook, rewind to Day 1 cozy base-building, then eerie midnight mystery.`;
    sendToFactory(idea, theme);
  };

  stage.querySelectorAll('[data-sp-pick]').forEach((b) => {
    b.onclick = () => {
      const n = SURVIVAL_NICHES.find((x) => x.id === b.dataset.spPick);
      if (!n) return;
      const inp = stage.querySelector('#spS1');
      if (inp) inp.value = n.fullTitle;
      saveNotes(readFormNotes());
      toast(`Đã chọn "${n.place}" làm bối cảnh Season 1`, 'success');
    };
  });

  stage.querySelectorAll('[data-sp-copy-niche]').forEach((b) => {
    b.onclick = () => {
      const n = SURVIVAL_NICHES.find((x) => x.id === b.dataset.spCopyNiche);
      if (!n) return;
      copy(`Bối cảnh: ${n.place}\nPart 1: ${n.partTitle}\nFull Story: ${n.fullTitle}\nThumbnail Hook: ${n.thumbHook}\nTwist: ${n.twist}`, `ý tưởng ${n.place}`);
    };
  });

  stage.querySelectorAll('[data-sp-factory]').forEach((b) => {
    b.onclick = () => {
      const n = SURVIVAL_NICHES.find((x) => x.id === b.dataset.spFactory);
      if (!n) return;
      sendToFactory(n.factoryIdea, n.place);
    };
  });

  stage.querySelectorAll('[data-sp-copy-prompt]').forEach((b) => {
    b.onclick = () => {
      const p = PROMPTS.find((x) => x.id === b.dataset.spCopyPrompt);
      if (p) copy(p.text, p.title);
    };
  });

  stage.querySelectorAll('[data-sp-chk]').forEach((cb) => {
    cb.onchange = () => {
      checks[cb.dataset.spChk] = cb.checked;
      saveChecks(checks);
      renderSurvivalPlaybookTab(stage, ctx);
    };
  });

  stage.querySelector('#spResetChecks').onclick = () => {
    if (!confirm('Đặt lại toàn bộ checklist về chưa hoàn thành?')) return;
    saveChecks({});
    renderSurvivalPlaybookTab(stage, ctx);
    toast('Đã đặt lại checklist', 'info');
  };
}
