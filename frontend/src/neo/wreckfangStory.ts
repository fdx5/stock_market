export const WF_GAME = "https://wreckfang.onrender.com/";
const CDN = "https://cdn.jsdelivr.net/gh/fdx5/wreckfang@";
export const WF_MEDIA = CDN + "4f277e4da76fe2a7d6df3dd39d457c6053c25ecc/";
export const WF_FILM = CDN + "e147a335f29e00e5b6acc4f300ffab00c5a837b1/master.m3u8";
export const WF_FILM_1080 = WF_FILM.replace("master.m3u8", "1080/index.m3u8");
// The film and original gallery stay pinned to Dec 25. New captures ship with the site.
export const wfImage = (name: string, small = false) => name.startsWith("d26-")
  ? `/img/wreckfang/${name}.jpg`
  : `${WF_MEDIA}img/${name}${small ? "-s" : ""}.webp`;
export const wfClip = (name: string) => `${WF_MEDIA}v/${name}.mp4`;

export type Text = readonly [ko: string, en: string];
export interface Shot { img: string; cap: Text; before?: string }
export interface Day { date: string; day: Text; title: Text; body: Text; result: Text; points: Text[]; shots: Shot[] }

/** Same distance from the start line, same car spacing and camera: 17 Dec build against Dec 25. */
export const WF_COMPARE: { key: string; name: Text; note: Text }[] = [
  { key: "rr", name: ["레드록 패스", "Red Rock"], note: ["주황색 필터 같던 하늘을 실측 하늘로 바꾸고, 바위와 노면을 스캔 자료로 다시 만들었습니다.", "The orange-filtered sky became a measured one; rock and road were rebuilt from scans."] },
  { key: "iv", name: ["아이언 밸리", "Iron Valley"], note: ["평면 그림이던 공장 배경이 실제 형태를 가진 건물과 철골로 바뀌었습니다.", "The painted factory backdrop is now built from real structures and steelwork."] },
  { key: "sr", name: ["스톰 리지", "Storm Ridge"], note: ["젖은 노면이 차와 숲을 비추고, 앞차가 물보라를 일으킵니다.", "Wet asphalt reflects cars and forest, and the car ahead throws up spray."] },
  { key: "pi", name: ["프리즘 빙하", "Prism Ice"], note: ["파란 얼음벽을 눈 덮인 산맥으로 바꾸고, 하늘을 가로지르는 루프를 세웠습니다.", "Blue ice walls gave way to snowy ranges with loops standing across the sky."] },
  { key: "ew", name: ["에코 동굴림", "Echo Woods"], note: ["각진 다각형 동굴이 굴곡과 습기가 있는 바위 동굴이 됐습니다.", "The faceted cave became damp, carved rock."] },
  { key: "ac", name: ["아주르 코스트", "Azure Coast"], note: ["현수교 너머로 바다 위 스카이웨이가 이어집니다.", "The suspended skyway now runs over the sea beyond the bridge."] },
];

export const WF_DAYS: Day[] = [
  { date: "12.17", day: ["목", "Thu"], title: ["고속도로에서 서킷으로", "From a highway to a circuit"],
    body: ["첫 버전은 적을 피하며 쏘는 고속도로 전투 게임이었습니다. 38분 뒤 8대가 겨루는 3D 레이싱으로 뼈대를 바꿨고, 그날 오후에는 서킷이 여섯 개로 늘었습니다.", "The first build was a highway shooter. Thirty-eight minutes later it was rebuilt as an eight-car 3D racer, and by the afternoon it had six circuits."],
    result: ["하루 만에 여섯 서킷에서 8대가 겨루는 레이싱 완성", "In one day: eight cars racing on six circuits"],
    points: [["차량 8종과 수동 무기", "Eight cars with manual weapons"], ["빙하·동굴 숲·해변 서킷 추가", "Glacier, cavern and seaside circuits"], ["기록 저장과 빗길 반사", "Saved records and wet reflections"]],
    shots: [{ img: "d17-menu", cap: ["11:22 첫 버전의 메인 화면", "11:22, the first title screen"] }, { img: "d17-road", cap: ["첫 버전의 고속도로 전투", "Highway combat in the first build"] }, { img: "d17-3d", cap: ["12:00 첫 3D 서킷", "12:00, the first 3D circuit"] }, { img: "d17-six", cap: ["16:30 여섯 번째 서킷", "16:30, the sixth circuit"] }] },
  { date: "12.18", day: ["금", "Fri"], title: ["루프, 끊어진 다리, 상점", "A loop, a broken bridge and a shop"],
    body: ["아이언 밸리에 수직 루프를, 아주르 코스트에 끊어진 다리를 놓았습니다. 상금으로 도장과 특수 무기를 사는 상점도 이날 열었습니다.", "Iron Valley got a vertical loop and Azure Coast a broken bridge. The shop opened too, selling paint and special weapons for prize money."],
    result: ["달리기만 하던 게임에 묘기와 성장의 재미가 생김", "Stunts to pull off and a car to build up"],
    points: [["서킷별 점프와 루프", "Jumps and loops"], ["차량별 세팅과 순위 보상", "Per-car builds and ranked rewards"], ["영어 지원", "English version"]],
    shots: [{ img: "d18-loop", cap: ["아이언 밸리의 첫 루프", "The first loop, Iron Valley"] }, { img: "d18-bridge", cap: ["끊어진 해안 다리 점프", "Jumping the broken bridge"] }, { img: "d18-shop", cap: ["상점의 도장 화면", "Paint in the shop"] }] },
  { date: "12.19", day: ["토", "Sat"], title: ["도로에 일반 차량이 달리기 시작", "Traffic takes to the road"],
    body: ["양방향으로 달리는 일반 차량이 들어와 추월과 회피가 훨씬 긴박해졌습니다. 산과 계곡은 실제 고도 자료로 다시 만들었습니다.", "Two-way traffic made overtaking far tenser. Mountains and valleys were rebuilt from real elevation data."],
    result: ["실제 도로처럼 마주 오는 차를 피해 달리는 긴장감", "The tension of a real road with oncoming cars"],
    points: [["일반 차량 30종 제작", "Thirty civilian vehicles"], ["실제 고도 자료로 만든 지형 6곳", "Six terrains from elevation data"], ["아이패드 조작과 화질 개선", "Better iPad controls and rendering"]],
    shots: [{ img: "d19-traffic", cap: ["트럭과 승용차 사이로 추월", "Threading through traffic"] }, { img: "d19-fleet", cap: ["일반 차량 30종", "The thirty civilian vehicles"] }, { img: "d19-night", cap: ["밤 도시를 배경으로 한 메인 화면", "The night-city title screen"] }] },
  { date: "12.20", day: ["일", "Sun"], title: ["부딪힌 자리가 찌그러진다", "Damage where it hits"],
    body: ["충돌한 지점의 차체가 찌그러지고 패널과 바퀴가 따로 망가집니다. 출발 전에는 카메라가 그리드를 훑고, 빙벽은 갈라지고 부서진 형태로 새로 조각했습니다.", "Bodywork dents at the point of impact, and panels and wheels fail separately. A camera sweeps the grid before the start, and the glacier walls were re-sculpted with cracks and ledges."],
    result: ["어디를 부딪혔는지 차를 보면 알 수 있음", "One look at the car tells you where it was hit"],
    points: [["부위별 파손과 화재", "Localised damage and fire"], ["출발 연출 카메라", "Cinematic grid camera"], ["앞을 내다보고 추월하는 상대", "Rivals that plan their overtakes"]],
    shots: [{ img: "d20-ice-b", before: "d20-ice-a", cap: ["빙벽: 이날 작업 전과 후", "Glacier wall, before and after"] }, { img: "d20-jump", cap: ["다시 만든 다리 점프", "The rebuilt bridge jump"] }, { img: "d20-loop", cap: ["루프 안쪽 카메라", "Inside the loop"] }] },
  { date: "12.21", day: ["월", "Mon"], title: ["관중석과 출발 신호, 그리고 음악", "Crowds, start lights and music"],
    body: ["서킷마다 관중석을 세우고 출발 신호를 맞췄습니다. 햇빛이 주변에 반사되는 빛을 미리 계산해 그늘이 자연스러워졌고, 배경음악도 이날 처음 들어갔습니다.", "Every circuit got grandstands and synchronised start lights. Bounced sunlight was baked in for natural shade, and the first soundtrack arrived."],
    result: ["출발선에 서면 경기장에 온 듯한 분위기", "The start line feels like a real event"],
    points: [["관중석과 출발 신호", "Grandstands and start lights"], ["흐르는 구름, 날리는 비와 눈", "Moving cloud, blown rain and snow"], ["무기와 휠 모델 재제작", "Rebuilt weapons and wheels"]],
    shots: [{ img: "d21-grid", cap: ["신호가 켜진 출발 그리드", "Lights on at the grid"] }, { img: "d21-stand", cap: ["관중석 앞 바이퍼 GT", "Viper GT by the grandstand"] }, { img: "d21-gun", cap: ["새로 만든 지붕 무기", "The new roof weapon"] }] },
  { date: "12.22", day: ["화", "Tue"], title: ["차체를 처음부터 다시", "New bodies from the ground up"],
    body: ["여덟 차종의 차체를 새로 모델링하고 도장을 여러 겹으로 쌓았습니다. 나무와 하늘은 실물을 스캔하고 촬영한 자료로 바꿨습니다.", "All eight cars received newly modelled bodies and layered paint. Trees and skies now come from scans and measured photographs."],
    result: ["장난감 같던 차가 실제 차에 가까운 모습으로", "Toy-like cars became believable ones"],
    points: [["새 차체와 램프, 유리", "New bodies, lamps and glass"], ["아슬아슬한 통과와 출발 타이밍 보상", "Near-miss and launch bonuses"], ["격파로 채우는 팽 모드", "Fang mode, charged by wrecks"]],
    shots: [{ img: "d22-viper-b", before: "d22-viper-a", cap: ["바이퍼 GT 앞모습, 작업 전과 후", "Viper GT nose, before and after"] }, { img: "d22-rain", cap: ["스톰 리지 터널의 젖은 노면", "Wet road in the Storm Ridge tunnel"] }] },
  { date: "12.23", day: ["수", "Wed"], title: ["서킷이 하늘로 올라가다", "The circuits leave the ground"],
    body: ["가장 큰 변화입니다. 모든 서킷에 공중 고가 트랙 ‘스카이웨이’를 놓았습니다. 수직 상승, 코르크스크루, 소용돌이, 초대형 점프가 서킷마다 다르게 이어집니다.", "The biggest change of all: every circuit gained a skyway, each with its own run of vertical climbs, corkscrews, vortexes and giant jumps."],
    result: ["땅 위 서킷이 360° 회전하고 날아오르는 하늘길로", "Flat circuits became roads that loop and fly"],
    points: [["서킷별로 다른 스카이웨이 6개", "Six different skyways"], ["제트 애프터버너", "Jet afterburner"], ["바다, 강, 얼음 재제작", "Rebuilt sea, rivers and ice"]],
    shots: [{ img: "d23-fly", cap: ["협곡 위를 나는 320m 점프", "A 320 m jump over the canyon"] }, { img: "d23-vortex", cap: ["나선형 트랙", "Into the spiral"] }, { img: "d23-loop", cap: ["빙하 위 524° 연속 루프", "524° through the double loop"] }, { img: "d23-wing-b", before: "d23-wing-a", cap: ["팬텀 RS 리어 윙, 작업 전과 후", "Phantom RS wing, before and after"] }] },
  { date: "12.24", day: ["목", "Thu"], title: ["하늘길을 받치는 철탑", "Steel under the skyway"],
    body: ["스카이웨이를 두꺼운 철골 탑으로 받치고, 터널은 산의 바위 속에 묻었습니다. 절벽과 구름의 세부 묘사도 다시 했습니다.", "Heavy steel towers now carry the skyway, and the tunnel sits inside the mountain's rock. Cliffs and clouds were redrawn in detail."],
    result: ["공중에 떠 있던 길이 실제 구조물처럼 튼튼해 보임", "A floating road now looks properly built"],
    points: [["대형 철골 탑", "Heavy steel towers"], ["바위 속 터널 입구", "A tunnel set in rock"], ["색마다 모양이 다른 휠", "A wheel shape for every rim colour"]],
    shots: [{ img: "d24-tunnel-b", before: "d24-tunnel-a", cap: ["스톰 리지 터널, 작업 전과 후", "Storm Ridge tunnel, before and after"] }, { img: "d24-tower", cap: ["아이언 밸리의 철탑과 스카이웨이", "Towers over Iron Valley"] }] },
  { date: "12.25", day: ["금", "Fri"], title: ["아스팔트와 엔진 소리", "Asphalt and engine notes"],
    body: ["스카이웨이에 거친 아스팔트 질감을 입혔습니다. 저녁에는 차종마다 회전수와 부하에 따라 엔진음이 달라지도록 하고, 부딪힌 쪽에서 충격음이 들리게 했습니다.", "The skyway gained the grain of asphalt. By evening, eight engine sounds responded to revs and load, and impacts came from the side that took the hit."],
    result: ["차체의 반사광과 소리로 주변 차의 움직임을 파악", "Reflections and sound help locate nearby cars"],
    points: [["젖은 도로에 비치는 램프와 물보라", "Lamp reflections and spray on wet roads"], ["바퀴와 차체의 움직임을 따로 계산", "Independent wheel and body motion"], ["기관총 음량 조정과 레이스 음악 5곡", "Quieter machine guns and five racing tracks"]],
    shots: [{ img: "d25-storm-b", before: "d25-storm-a", cap: ["스톰 리지 소용돌이, 작업 전과 후", "Storm Ridge vortex, before and after"] }, { img: "d25-iron", cap: ["아이언 밸리 스카이웨이", "Iron Valley skyway"] }] },
  { date: "12.26", day: ["토", "Sat"], title: ["바퀴와 도로가 만나는 순간", "Where the tyres meet the road"],
    body: ["일반 차량 30종의 차축을 기준으로 물보라와 바퀴 자국을 맞췄습니다. 경주차가 뒤집히면 그림자는 노면에 남고 옆면이나 지붕이 닿은 곳에서 불꽃이 튑니다.", "Spray and tracks now follow the axles of 30 traffic models. When a racer rolls, its shadow stays on the road and sparks fly where the roof or side hits."],
    result: ["좌우 경사에서 전복 자세 242가지를 검사", "242 rollover positions tested on left and right slopes"],
    points: [["동굴 천장과 입구 아치를 연결하고 터널 안에서 물보라를 줄임", "Cave roofs meet stone arches and spray tapers inside tunnels"], ["제동 안내선을 노면에 그려 넣고 가속판 유리 아래로 빛을 이동", "Braking guides sit in the asphalt and light travels under the boost panels"], ["보급품에 다가가면 표지가 낮아지고 획득한 자리에서 빛이 퍼짐", "Pickup signs retract on approach and light spreads from the pad on collection"], ["파손된 후미등의 잔상은 끄고 날개 끝에서 수증기가 흐르게 조정", "Broken lamps lose their light trails and vapour streams from the wing tips"], ["저녁에는 상점 데칼을 10종에서 20종으로 확대", "The evening update doubled the decal collection to 20"]],
    shots: [{ img: "d26-start", cap: ["스톰 리지 출발 신호와 빗길에 비친 녹색 불빛", "Green lights reflected on the wet grid at Storm Ridge"] }, { img: "d26-roll", cap: ["프리즘 빙하의 보급 구간에서 뒤집힌 경주차", "A rollover between pickups at Prism Ice"] }] },
];

export const WF_CIRCUITS: { key: string; name: Text; lap: string; text: Text }[] = [
  { key: "rr", name: ["레드록 패스", "Red Rock"], lap: "6.10", text: ["붉은 협곡 위 수직 상승과 3회전 코르크스크루", "A vertical climb and triple corkscrew over a red canyon"] },
  { key: "iv", name: ["아이언 밸리", "Iron Valley"], lap: "6.69", text: ["제철소를 휘감는 연속 루프와 횡 대회전", "Double loop and grand carousel around the steelworks"] },
  { key: "sr", name: ["스톰 리지", "Storm Ridge"], lap: "6.86", text: ["폭풍 속 깔때기 소용돌이를 두 바퀴", "Two turns of a vortex inside the storm"] },
  { key: "pi", name: ["프리즘 빙하", "Prism Ice"], lap: "6.62", text: ["설산 위 배면 주행과 연속 루프", "Upside down and twice around above the snow"] },
  { key: "ew", name: ["에코 동굴림", "Echo Woods"], lap: "6.39", text: ["숲을 뚫고 나가는 4회전 코르크스크루", "A four-turn corkscrew out of the forest"] },
  { key: "ac", name: ["아주르 코스트", "Azure Coast"], lap: "6.59", text: ["바다 위 거대한 소용돌이와 배면 주행", "A giant vortex and an inverted run above the sea"] },
];

export const WF_CARS: { key: string; name: string; text: Text }[] = [
  { key: "viper", name: "VIPER GT", text: ["머슬카 · 드리프트 특화", "Muscle car · built to drift"] },
  { key: "phantom", name: "PHANTOM RS", text: ["스포츠카 · 가속과 최고속", "Sports car · acceleration and top speed"] },
  { key: "hellbent", name: "HELLBENT 32", text: ["핫로드 · 직선 가속", "Hot rod · straight-line punch"] },
  { key: "aero", name: "AERO X1", text: ["포뮬러 · 고속 선회", "Formula · high-speed corners"] },
  { key: "baja", name: "BAJA V8", text: ["픽업 · 비포장과 충돌에 강함", "Pickup · tough on dirt and contact"] },
  { key: "switch", name: "SWITCH RX", text: ["랠리 해치 · 급선회", "Rally hatch · tight turns"] },
  { key: "dust", name: "DUST JACK", text: ["버기 · 험로와 빠른 방향 전환", "Buggy · rough ground, quick hands"] },
  { key: "goliath", name: "GOLIATH 6×6", text: ["헤비 트럭 · 중장갑과 충돌", "Heavy truck · armour and ramming"] },
];

/** What the engineering bought, in figures measured on the game itself. */
export const WF_LEAPS: { img: string; title: Text; how: Text; from?: Text; to: Text; unit: Text }[] = [
  { img: "d24-tower", title: ["길이 하늘까지 이어집니다", "Roads that reach the sky"], how: ["벽과 천장을 타고 달려도 차가 떨어지지 않도록 주행 방식을 새로 만들었습니다. 덕분에 루프와 소용돌이, 대형 점프를 한 바퀴 안에 담았습니다.", "New driving physics keep the car on walls and ceilings, so one lap can hold loops, vortexes and giant jumps."], from: ["2.33 km", "2.33 km"], to: ["6.69 km", "6.69 km"], unit: ["아이언 밸리 한 바퀴", "one lap of Iron Valley"] },
  { img: "car-viper", title: ["차가 진짜 차처럼 보입니다", "Cars that look like cars"], how: ["차 한 대를 이루는 면을 두 배 넘게 늘려 차체의 굴곡과 바퀴, 램프까지 살렸습니다.", "Each car is built from more than twice as many surfaces, down to its curves, wheels and lamps."], from: ["최대 9.1만", "up to 91,000"], to: ["최대 22.4만", "up to 224,000"], unit: ["차 한 대를 이루는 면의 수", "surfaces per car"] },
  { img: "d25-iron", title: ["그릴 대상을 먼저 고릅니다", "Choosing what to draw"], how: ["눈에 보이는 것만 골라 그리고 무거운 계산은 미리 해 두었습니다. 화질을 높이면서도 움직임은 더 부드러워졌습니다.", "The game draws only what you can see and prepares heavy work ahead of time, so better pictures came with smoother motion."], from: ["53 FPS", "53 FPS"], to: ["60 FPS", "60 FPS"], unit: ["아이언 밸리 1초당 화면 수, 12월 22일 작업 전후\u2060*", "Iron Valley frame rate, before and after 22 December*"] },
  { img: "d22-rain", title: ["빛과 비가 실제처럼 움직입니다", "Light and rain that behave"], how: ["젖은 길에 앞차의 불빛이 비치고 터널을 나서면 눈이 부십니다. 실제 하늘과 바위, 지형 자료를 바탕으로 만들었습니다.", "Tail lamps shine in the wet road and daylight dazzles at the tunnel mouth, built from real skies, rock scans and terrain data."], to: ["실제 지형 6곳", "6 real terrains"], unit: ["고도 자료로 만든 산과 계곡", "mountains and valleys from elevation data"] },
];

export const WF_STATS: { value: string; label: Text }[] = [
  { value: String(WF_DAYS.length), label: ["개발 기록 일수", "days documented"] },
  { value: String(WF_CIRCUITS.length), label: ["서킷", "circuits"] },
  { value: String(WF_CARS.length), label: ["경주차", "race cars"] },
  { value: "60", label: ["PC 출발 구간 평균 FPS*", "average FPS at the start on PC*"] },
];

export const WF_UPDATES: typeof WF_COMPARE = [
  { key: "grid", name: ["출발 신호", "Start lights"], note: ["꺼진 신호등 안쪽을 보세요. 렌즈를 안으로 들이고 차광판을 달았습니다. 출발선 도색도 아스팔트에 직접 그려 넣어 빗길에서 흰 선과 검은 칸이 구분됩니다.", "Look inside the unlit lamp. Each lens now sits behind a hood. Painting the grid directly into the asphalt helps the checks stand out in the rain."] },
  { key: "vault", name: ["빗길 터널", "Wet tunnel"], note: ["천장 조명 아래를 보세요. 예전에는 반사광이 도로 한 줄에 붙어 있었습니다. 이제 카메라가 차선을 옮기면 노면 경사와 보는 각도에 따라 빛도 움직입니다.", "Look below the ceiling lamps. Their reflections used to stick to one strip of road. As the camera changes lanes, the light moves with the viewing angle and the slope."] },
  { key: "jet", name: ["니트로", "Nitro"], note: ["배기구가 가운데 하나인데 빛은 두 줄로 갈라졌습니다. 여덟 차종의 배기구 위치를 재서 불꽃과 빗길 반사에 같은 좌표를 썼습니다.", "One central exhaust used to cast two streaks of light. We measured the outlets on all eight cars and used the same positions for flames and wet-road reflections."] },
  { key: "shield", name: ["실드", "Shield"], note: ["오른쪽에서 탄환이 날아옵니다. 실드 전체를 덮던 격자 무늬를 줄이고 맞은 곳에서 파문을 퍼뜨려, 어느 쪽에서 공격받았는지 알 수 있게 했습니다.", "A shot comes from the right. We softened the grid over the shield and sent ripples out from the hit so you can read the direction of fire."] },
];

type Note = { title: Text; body: Text; tag: string };

export const WF_METHODS: Note[] = [
  { tag: "JavaScript · Three.js",
    title: ["차와 도로가 같은 곡선을 따라갑니다", "One curve guides the car and the road"],
    body: ["높이가 다른 점을 부드러운 곡선으로 잇고 약 1m마다 진행 방향과 노면의 기울기를 구합니다. 차의 위치는 출발선에서 달린 거리와 중앙선에서 벗어난 거리로 나타냅니다. 루프에서 차가 거꾸로 매달려도 좌우 조작은 도로를 기준으로 유지됩니다.", "We join points at different heights with a smooth curve and sample the road’s direction and tilt roughly every metre. Distance along the lap and offset from the centre line locate each car. Steering stays relative to the road even when a loop turns the car upside down."] },
  { tag: "10 ms",
    title: ["화면 한 장 사이에도 여러 번 달립니다", "Several driving steps per frame"],
    body: ["조향과 가속, 충돌을 한 번에 최대 0.01초씩 계산합니다. 화면을 그리기까지 0.016초가 흘렀다면 0.01초와 0.006초로 나눠 차를 두 번 움직입니다. 고속으로 달리는 차가 한 번에 너무 멀리 이동해 접촉을 놓칠 가능성을 줄입니다.", "Steering, acceleration and collisions advance by at most 10 milliseconds per step. A 16 ms frame gets two steps of 10 and 6 ms. Shorter moves reduce the chance of a fast car skipping past a contact between frames."] },
  { tag: "Blender · WebGL 2 · GLSL",
    title: ["돌 28,400개로 만든 아스팔트", "Asphalt made from 28,400 stones"],
    body: ["Blender에서 한 변이 1.6m인 바닥에 돌을 깔고 표면 방향과 밝기를 896×896 이미지에 미리 담았습니다. 주행 중에는 셰이더가 이 지도를 읽어 작은 돌의 요철을 그립니다. 빗물이 고인 곳에서는 요철을 약하게 보여 줍니다.", "In Blender we laid stones across a 1.6 m square and baked their surface directions and brightness into a single 896 × 896 texture. A shader reads that map as you drive, softening the grain where water pools."] },
  { tag: "Web Audio",
    title: ["눈을 돌리지 않고도 들리는 충돌 방향", "Hearing which side took the hit"],
    body: ["차종별 엔진음에 회전수와 부하를 반영해 가속할 때와 페달에서 발을 뗄 때의 소리를 구분했습니다. 충격음은 접촉 지점에 맞춰 좌우로 보내고, 같은 패널이 연달아 부딪히면 울림을 줄였습니다.", "Engine sounds respond to revs and load so you can hear when the driver lifts off. Each impact is panned to its point of contact, with less resonance when the same panel takes several hits in a row."] },
  { tag: "Playwright · Chrome",
    title: ["같은 장면에서 고치고, 한 바퀴를 다시 돕니다", "Recreate the scene, then run the lap"],
    body: ["먼저 카메라와 차 위치를 고정해 수정 전후를 비교합니다. 그다음 AI 운전자의 조향을 플레이어 차량에 연결하고 전투와 충돌을 켠 채 달립니다. 전복 때 그림자가 차와 함께 뒤집히는 문제도 이 주행에서 발견했습니다.", "We lock the camera and car positions for before-and-after captures. Then an AI driver steers the player car with combat and collisions enabled. That run revealed a shadow flipping over with a rolling car."] },
  { tag: "Vite · jsDelivr · Render",
    title: ["배포한 파일과 주행 화면을 대조합니다", "Check the build that reaches the browser"],
    body: ["Vite로 빌드한 파일과 대용량 그래픽·음원은 버전을 지정해 CDN에서 불러옵니다. 12월 26일 오후 3시까지 배포할 때마다 파일 6개씩 총 72개 응답을 비교했습니다. 마지막으로 새 브라우저에서 실제로 읽은 버전을 확인하고 출발 구간을 달렸습니다.", "The Vite build, graphics and audio load from pinned versions on the CDN. By 3 pm on 26 December we had compared six files per release, 72 responses in all, then opened a fresh browser to verify the loaded version and drive the start."] },
];

export const WF_SKILLS: Note[] = [
  { tag: "0.5 s", title: ["퍼펙트 스타트", "Perfect start"],
    body: ["출발 직전 마지막 0.5초에 가속이나 니트로를 새로 누르세요. 1.1초간 자동으로 가속하고 팽 게이지가 20 오릅니다. 자동 가속을 쓰면 니트로로 타이밍을 맞출 수 있습니다.", "Press the accelerator or nitro in the last half-second of the countdown for 1.1 seconds of boost and 20 FANG points. With automatic throttle, time the nitro button."] },
  { tag: "+25 NITRO", title: ["클린 추월", "Clean pass"],
    body: ["라이벌 바로 뒤에서 5~25m 간격을 0.4초 유지하세요. 추월 준비가 뜨면 2.5초 안에 접촉이나 코스 이탈 없이 5m 앞서세요. 니트로를 최대 25 받고 3초 동안 더 강하게 가속할 수 있습니다. 같은 상대에게는 한 바퀴에 한 번만 적용됩니다.", "Follow a rival in line, 5–25 m back, for 0.4 seconds. Once ready, get 5 m ahead within 2.5 seconds without contact or leaving the road. Earn up to 25 nitro and stronger boost for 3 seconds, once per rival per lap."] },
  { tag: "1.3 m", title: ["아찔한 통과", "Near miss"],
    body: ["일반 차량을 빠르게 스쳐 지날 때 차체 사이가 1.3m 이내면 같은 방향은 니트로 7, 마주 오는 차는 14를 받습니다. 닿지 않고 0.5m 미만으로 통과하면 6이 더 붙습니다. 마주 오는 차라면 한 번에 20입니다.", "Pass traffic at speed with up to 1.3 m of clearance for 7 nitro in the same direction or 14 against traffic. Leave less than 0.5 m without touching for another 6. That makes 20 for a close oncoming pass."] },
  { tag: "6 s", title: ["팽 모드", "FANG mode"],
    body: ["클린 코너와 추월, 드리프트, 격파를 이어 게이지를 채우세요. 미션 하나를 끝내면 니트로가 가득 차고 게이지가 40 오릅니다. 100에 도달하면 팽 모드가 자동으로 켜져 6초간 니트로가 줄지 않고 공격력이 25% 오릅니다.", "Chain clean corners, passes, drifts and takedowns. A mission refills nitro and adds 40 points to the meter. Reach 100 and FANG kicks in automatically for 6 seconds of unlimited nitro and 25% more damage."] },
];

export const WF_DECALS: Text[] = [
  ["인페르노", "Inferno"], ["도깨비불", "Ghost Flame"], ["불사조", "Phoenix"], ["썬더 볼트", "Thunderbolt"], ["샤크 바이트", "Shark Bite"],
  ["벚꽃 폭풍", "Cherry Storm"], ["거센 파도", "High Tide"], ["애시드 스컬", "Acid Skull"], ["킹 코브라", "King Cobra"], ["네온 선셋", "Neon Sunset"],
];
