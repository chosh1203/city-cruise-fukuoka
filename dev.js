import * as THREE from 'three';
import { TilesRenderer, WGS84_ELLIPSOID, OBJECT_FRAME } from '3d-tiles-renderer/three';
import { ReorientationPlugin, GLTFExtensionsPlugin, CesiumIonAuthPlugin, TileCompressionPlugin, UnloadTilesPlugin } from '3d-tiles-renderer/three/plugins';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

const CC_LITE = !!window.CC_LITE; // 깨끗한 맵
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const $ = id => document.getElementById(id);
const D2R = Math.PI / 180;

// ------------------------------------------------------------ geo frame
const ORIGIN = { lat: 33.5915, lon: 130.4065, h: 34.0 };   // 나카스 중심, 타원체고(m)
const frameInv = new THREE.Matrix4();
WGS84_ELLIPSOID.getObjectFrame(ORIGIN.lat * D2R, ORIGIN.lon * D2R, ORIGIN.h, 0, 0, 0, frameInv, OBJECT_FRAME);
frameInv.invert();
const _v = new THREE.Vector3();
function geo(lat, lon, h = ORIGIN.h) {
  WGS84_ELLIPSOID.getCartographicToPosition(lat * D2R, lon * D2R, h, _v);
  return _v.clone().applyMatrix4(frameInv);
}
// 로컬 축: +Y 위, +Z 북, +X 서
const E_DIR = geo(ORIGIN.lat, ORIGIN.lon + 0.001).sub(geo(ORIGIN.lat, ORIGIN.lon)).normalize();
const N_DIR = geo(ORIGIN.lat + 0.001, ORIGIN.lon).sub(geo(ORIGIN.lat, ORIGIN.lon)).normalize();
function toLatLon(p) { // 근사 역변환 (지도용)
  const o = geo(ORIGIN.lat, ORIGIN.lon);
  const d = p.clone().sub(o);
  return { lat: ORIGIN.lat + d.dot(N_DIR) / 111000, lon: ORIGIN.lon + d.dot(E_DIR) / (111000 * Math.cos(ORIGIN.lat * D2R)) };
}

// 탐방 구역
const BOUNDS = { s: 33.5832, n: 33.5992, w: 130.3925, e: 130.4255 };
const HARD = 70; // 경계 바깥 허용 m

// ------------------------------------------------------------ data
const CWY = { grid: new Map() }; // 차도 판정 격자(buildWorld에서 채움) — buildWorld가 아래 정의보다 먼저 실행되므로 맨 위에 둠
const IMG = 'https://upload.wikimedia.org/wikipedia/commons/';
const TH = (p, f) => `https://upload.wikimedia.org/wikipedia/commons/thumb/${p}/${f}/1280px-${f}`;
const THF = (p, n) => TH(p, encodeURIComponent(n.replace(/ /g, '_')));
const POIS = [
 { id:'parco', area:'TENJIN', ko:'후쿠오카 파르코', ja:'福岡パルコ', en:'Fukuoka PARCO', lat:33.590796, lon:130.398607, r:42,
   photo:TH('5/53','Fukuoka-Parco_20180916.jpg'),
   desc:'텐진역과 바로 연결된 패션·캐릭터 쇼핑몰. 본관과 신관으로 나뉘며 젊은 감각의 브랜드, 애니메이션·캐릭터 숍, 지하 식당가가 모여 있어 텐진 쇼핑의 출발점으로 불립니다.',
   todo:['캐릭터·애니메이션 숍과 팝업 스토어 구경','지하 식당가에서 후쿠오카 로컬 맛집 탐방','니시테츠 텐진역·지하철 텐진역과 바로 연결'],
   addr:'福岡市中央区天神2-11-1', hours:'10:00–20:30 (매장별 상이)', url:'https://fukuoka.parco.jp/' },
 { id:'mitsukoshi', area:'TENJIN', ko:'후쿠오카 미츠코시', ja:'福岡三越', en:'Fukuoka Mitsukoshi', lat:33.588654, lon:130.400185, r:45,
   photo:TH('a/ae','Solaria_Terminal_Building_20130718.jpg'),
   desc:'니시테츠 후쿠오카(텐진)역 건물에 자리한 백화점. 역 플랫폼 아래층에 있어 버스터미널·전철과 곧바로 이어지며, 명품과 규슈 특산 식품관이 유명합니다.',
   todo:['지하 식품관에서 규슈 디저트·명란젓 쇼핑','라이온 광장 앞에서 만남의 장소 체험','니시테츠 버스터미널 연결'],
   addr:'福岡市中央区天神2-1-1', hours:'10:00–20:00', url:'https://www.mistore.jp/store/fukuoka.html' },
 { id:'solaria', area:'TENJIN', ko:'솔라리아 플라자', ja:'ソラリアプラザ', en:'Solaria Plaza', lat:33.58909, lon:130.398909, r:38,
   photo:IMG+'9/9f/Solariaplaza_afterrenewal-front.jpg',
   desc:'텐진 한가운데의 복합 상업 빌딩. 패션, 라이프스타일 숍과 레스토랑이 모여 있고, 건물 앞 광장은 이벤트와 만남의 장소로 쓰입니다.',
   todo:['1층 광장의 이벤트·팝업 구경','상층 레스토랑에서 식사','텐진 지하상가로 바로 이동'],
   addr:'福岡市中央区天神2-2-43', hours:'10:00–20:30 (매장별 상이)', url:'https://solariaplaza.com/' },
 { id:'one', area:'TENJIN', ko:'원 후쿠오카 빌딩', ja:'ONE FUKUOKA BLDG.', en:'ONE FUKUOKA BLDG.', lat:33.590795, lon:130.399842, r:40,
   photo:TH('d/dd','ONE_FUKUOKA_BLDG_%282%29.jpg'),
   desc:'텐진 재개발 ‘텐진 빅뱅’을 상징하는 대형 복합 빌딩으로, 옛 텐진코어·후쿠오카 빌딩 자리에 들어섰습니다. 상업시설, 오피스, 호텔이 한 건물에 모여 있습니다.',
   todo:['텐진 교차로를 내려다보는 새 랜드마크 감상','상업 층에서 쇼핑과 식사','※ 2024년도 PLATEAU 데이터 이후 준공되어 3D 건물이 다를 수 있음'],
   addr:'福岡市中央区天神1-11-1', hours:'매장별 상이', url:'https://onefukuokabldg.jp/' },
 { id:'daimaru', area:'TENJIN', ko:'다이마루 후쿠오카 텐진점', ja:'大丸福岡天神店', en:'Daimaru Fukuoka Tenjin', lat:33.588641, lon:130.402063, r:45,
   photo:TH('f/f7','Nishinippon-shinbunBLDG.jpg'),
   desc:'텐진 남쪽의 대형 백화점. 본관과 동관 사이 유리 아트리움 ‘엘가라’가 특징이며, 명품과 식품관, 레스토랑이 충실합니다.',
   todo:['엘가라 아트리움 산책','지하 식품관 쇼핑','텐진미나미역과 연결'],
   addr:'福岡市中央区天神1-4-1', hours:'10:00–20:00', url:'https://www.daimaru-fukuoka.jp/' },
 { id:'acros', area:'TENJIN', ko:'아크로스 후쿠오카', ja:'アクロス福岡', en:'ACROS Fukuoka', lat:33.591488, lon:130.402445, r:55,
   photo:TH('2/25','Acros_Fukuoka_%2852406826%29.jpeg'),
   desc:'계단식 옥상 정원 ‘스텝 가든’으로 유명한 문화 복합시설. 건물 남쪽 면 전체가 숲처럼 녹지로 덮여 있어 텐진 중앙공원과 하나의 풍경을 이룹니다. 콘서트홀과 전시 공간이 있습니다.',
   todo:['스텝 가든을 올라 도심 전망 감상','후쿠오카 심포니홀 공연 관람','텐진 중앙공원과 함께 산책'],
   addr:'福岡市中央区天神1-1-1', hours:'스텝 가든 9:00–18:00 (계절별 상이)', url:'https://www.acros.or.jp/' },
 { id:'park', area:'TENJIN', ko:'텐진 중앙공원', ja:'天神中央公園', en:'Tenjin Central Park', lat:33.590413, lon:130.402954, r:55,
   photo:IMG+'e/e7/Fukuoka_Acros.JPG',
   desc:'아크로스 후쿠오카와 나카강 사이에 펼쳐진 도심 공원. 옛 후쿠오카현 공회당 귀빈관(중요문화재)이 남아 있고, 강 건너 나카스의 야경이 잘 보입니다.',
   todo:['구 후쿠오카현 공회당 귀빈관 관람','나카강변 산책과 나카스 야경 감상','잔디 광장에서 휴식'],
   addr:'福岡市中央区天神1丁目', hours:'상시 개방', url:'' },
 { id:'yatai', area:'NAKASU', ko:'나카스 야타이 거리', ja:'中洲屋台', en:'Nakasu Yatai Stalls', lat:33.590238, lon:130.408493, r:45,
   photo:TH('3/39','Nakasu02.jpg'),
   desc:'해가 지면 나카강변을 따라 포장마차(야타이)가 줄지어 불을 밝힙니다. 돈코츠 라멘, 오뎅, 야키토리를 강바람과 함께 즐기는 후쿠오카의 대표 밤 풍경입니다.',
   todo:['돈코츠 라멘과 오뎅으로 야식','강에 비친 나카스 네온 감상 — 야간 모드 추천','현지인과 나란히 앉는 야타이 문화 체험'],
   addr:'福岡市博多区中洲1丁目 (清流公園 부근)', hours:'대체로 18:00–24:00 (날씨·점포별 상이)', url:'https://yokanavi.com/' },
 { id:'riverain', area:'NAKASU', ko:'하카타 리버레인', ja:'博多リバレイン', en:'Hakata Riverain', lat:33.5948, lon:130.4058, r:50,
   photo:TH('5/5e','%E5%8D%9A%E5%A4%9A%E3%83%AA%E3%83%90%E3%83%AC%E3%82%A4%E3%83%B3%E3%83%A2%E3%83%BC%E3%83%AB_by_TAKASHIMAYA.JPG'),
   desc:'나카스카와바타역 위에 자리한 복합시설. 명품 쇼핑몰과 호텔, 후쿠오카 아시아 미술관이 함께 있어 쇼핑과 예술을 한 번에 즐길 수 있습니다.',
   todo:['후쿠오카 아시아 미술관 관람','리버레인 몰 쇼핑','하카타좌·카와바타 상점가와 함께 둘러보기'],
   addr:'福岡市博多区下川端町3-1', hours:'10:00–19:00 (시설별 상이)', url:'https://riverain.co.jp/' },
 { id:'hakataza', area:'NAKASU', ko:'하카타좌', ja:'博多座', en:'Hakataza Theater', lat:33.595686, lon:130.406639, r:40,
   photo:IMG+'f/f9/Hakataza001.jpg',
   desc:'가부키와 뮤지컬, 연극이 상연되는 규슈 최대급 극장. 하카타의 전통 공연 문화를 잇는 상징적인 무대입니다.',
   todo:['가부키·뮤지컬 공연 관람','극장 굿즈 숍 둘러보기'],
   addr:'福岡市博多区下川端町2-1', hours:'공연별 상이', url:'https://www.hakataza.co.jp/' },
 { id:'kushida', area:'NAKASU', ko:'구시다 신사', ja:'櫛田神社', en:'Kushida Shrine', lat:33.59307, lon:130.410684, r:45,
   photo:IMG+'4/4b/Kushidajinjafukuoka01.jpg',
   desc:'하카타의 수호신을 모시는 신사로 ‘오쿠시다상’이라 불립니다. 매년 7월 하카타 기온 야마카사 축제의 출발점이며, 경내에 화려한 장식 가마가 전시되어 있습니다.',
   todo:['장식 야마카사(가마) 관람','하카타 역사관 방문','카와바타 상점가 산책'],
   addr:'福岡市博多区上川端町1-41', hours:'4:00–22:00 경내', url:'' },
 { id:'canal', area:'NAKASU', ko:'캐널시티 하카타', ja:'キャナルシティ博多', en:'Canal City Hakata', lat:33.589672, lon:130.411141, r:80,
   photo:TH('9/9f','Canal_City_Hakata_2011.jpg'),
   desc:'건물 사이로 인공 운하가 흐르는 대형 복합 상업시설. 쇼핑, 극장, 호텔, 라멘 스타디움이 모여 있고 운하 분수 쇼가 열립니다.',
   todo:['운하 분수 쇼 관람','라멘 스타디움에서 전국 라멘 비교','쇼핑과 영화관'],
   addr:'福岡市博多区住吉1-2', hours:'10:00–21:00 (매장별 상이)', url:'https://canalcity.co.jp/' },
 { id:'jrcity', area:'HAKATA', ko:'JR 하카타시티 · 아뮤플라자', ja:'JR博多シティ・アミュプラザ博多', en:'JR Hakata City', lat:33.5904, lon:130.4206, r:85,
   photo:IMG+'b/b0/JR_Hakata_City_2016.jpg',
   desc:'하카타역 빌딩 전체를 이루는 복합시설. 아뮤플라자 하카타, 한큐 백화점, 옥상 정원과 철도 신사가 있으며 역 광장의 크리스마스 일루미네이션이 유명합니다.',
   todo:['옥상 ‘츠바메노모리 광장’에서 열차 전망','레스토랑 층 ‘시티 다이닝 쿠텐’','역 앞 광장 일루미네이션'],
   addr:'福岡市博多区博多駅中央街1-1', hours:'10:00–20:00 (매장별 상이)', url:'https://www.jrhakatacity.com/' },
 { id:'kitte', area:'HAKATA', ko:'KITTE 하카타', ja:'KITTE博多', en:'KITTE Hakata', lat:33.588889, lon:130.419443, r:45,
   photo:TH('4/42','KITTE-Hakata_Fukuoka_Japan_beta.jpg'),
   desc:'하카타역 하카타 출구 앞의 상업 빌딩. 마루이 백화점과 다양한 맛집 층이 있으며, 외벽 프로젝션 매핑이 밤의 역 광장을 밝힙니다.',
   todo:['지하·고층 식당가 맛집 탐방','밤 외벽 프로젝션 매핑 감상','하카타역 광장과 함께 둘러보기'],
   addr:'福岡市博多区博多駅中央街9-1', hours:'10:00–21:00 (매장별 상이)', url:'https://kitte-hakata.jp/' },
 { id:'station', area:'HAKATA', ko:'하카타역 앞 광장', ja:'博多駅前広場', en:'Hakata Station Square', lat:33.5896, lon:130.4190, r:55,
   photo:TH('e/e6','JR_Hakata_City_2011_Jan.jpg'),
   desc:'신칸센과 JR, 지하철이 모이는 규슈의 관문. 역 서쪽 하카타 출구 앞 광장은 계절마다 이벤트와 일루미네이션이 열리는 하카타의 얼굴입니다.',
   todo:['신칸센·JR·지하철 환승의 중심','겨울 크리스마스 마켓과 일루미네이션','에키벤(역 도시락) 쇼핑'],
   addr:'福岡市博多区博多駅中央街1-1', hours:'상시', url:'https://www.jrkyushu.co.jp/' },
 { id:'iwataya', area:'TENJIN', ko:'이와타야 본점', ja:'岩田屋本店', en:'Iwataya Main Store', lat:33.588750, lon:130.397397, r:36,
   photo:THF('3/32','Iwataya Main Building 20150604.JPG'),
   desc:'1936년 창업한 후쿠오카의 대표 백화점. 녹색 유리 원통이 서 있는 본관과 신관 두 건물로 이루어져 있고, 명품·화장품·규슈 식품관과 레스토랑가가 모여 있습니다.',
   todo:['본관 지하 식품관에서 규슈 디저트·선물 쇼핑','신관 7층 레스토랑가 「이트 파라다이스」에서 식사','본관 7층 입장료 서점 「분키츠 후쿠오카 텐진」 들러 보기'],
   addr:'福岡市中央区天神2-5-35', hours:'10:00–20:00 (신관 7F 레스토랑가 11:00–22:00)', url:'https://www.mistore.jp/store/iwataya.html' },
 { id:'cityhall', area:'TENJIN', ko:'후쿠오카 시청·서쪽 후레아이 광장', ja:'福岡市役所・西側ふれあい広場', en:'Fukuoka City Hall & West Plaza', lat:33.590148, lon:130.401685, r:45,
   photo:THF('9/9a','Façade of Fukuoka City Hall 8-1 Tenjin-1-chōme Chūō-ku Fukuoka City 20221124.jpg'),
   desc:'건축가 기쿠타케 기요노리가 설계한 15층 시청사와 그 서쪽의 잔디 광장. 광장은 마켓·축제·크리스마스 행사 등 텐진의 큰 이벤트 무대로 쓰입니다.',
   todo:['서쪽 광장의 계절 이벤트·마켓 구경','다이마루 유리 지붕 통로에서 바로 연결','텐진 중앙공원·아크로스 후쿠오카로 산책'],
   addr:'福岡市中央区天神1-8-1', hours:'광장 자유 이용 (시청 업무시간은 공식 사이트 참고)', url:'https://www.city.fukuoka.lg.jp/' },
 { id:'kego', area:'TENJIN', ko:'케고 공원·케고 신사', ja:'警固公園・警固神社', en:'Kego Park & Kego Shrine', lat:33.588146, lon:130.399067, r:34,
   photo:THF('b/b2','Kego Park the NE view from the SW side Tenjin 2-chōme Chūō-ku Fukuoka 20231114.jpg'),
   desc:'텐진 한복판의 쉼터 공원과 그 남쪽의 케고 신사. 신사는 옛 후쿠오카성의 수호 신사였고, 2022년 완공된 9층 사무소 빌딩에는 카페가 들어서 있습니다. 겨울에는 공원 일루미네이션이 유명합니다.',
   todo:['겨울 일루미네이션 시즌 밤 산책','케고 신사 참배와 고슈인 받기','경내 무료 족욕탕에서 잠시 쉬어 가기'],
   addr:'福岡市中央区天神2-2-20 (警固神社)', hours:'신사 개문 5:30–18:00 · 공원 자유 이용' },
 { id:'akarenga', area:'TENJIN', ko:'후쿠오카시 아카렌가 문화관', ja:'福岡市赤煉瓦文化館', en:'Fukuoka City Akarenga Cultural Center', lat:33.593141, lon:130.401868, r:26,
   photo:THF('d/d4','Fukuoka City Akarenga Cultural Center the façade Tenjin 1-chōme Chūō-ku Fukuoka 20250909 162538.jpg'),
   desc:'1909년 옛 일본생명 규슈지점으로 지어진 붉은 벽돌 건물로, 다쓰노 긴고·가타오카 야스스미가 설계했습니다. 국가 중요문화재이며 작은 탑과 돔 지붕이 특징입니다.',
   todo:['메이지 시대 붉은 벽돌 외관과 돔 지붕 감상','아르누보 대리석 벽난로 등 내부 둘러보기 (무료)','바로 옆 텐진 브릭 크로스와 함께 보기'],
   addr:'福岡市中央区天神1-15-30', hours:'9:00–21:00 · 월요일 휴관(공휴일이면 다음 날) · 입관 무료' },
 { id:'kihinkan', area:'TENJIN', ko:'구 후쿠오카현 공회당 귀빈관', ja:'旧福岡県公会堂貴賓館', en:'Former Fukuoka Prefectural Public Hall Guest House', lat:33.591608, lon:130.404432, r:30,
   photo:THF('0/0d','Former Fukuoka Prefecture Public Hall Distinguished Guest House the three-quarter view Fukuoka 20231123 174240.jpg'),
   desc:'1910년 규슈 오키나와 8현 연합 공진회의 귀빈 접대소로 지어진 프렌치 르네상스 양식 목조 건물. 국가 중요문화재로, 나카 강변 텐진 중앙공원 안에 있습니다.',
   todo:['1·2층 귀빈실과 식당 등 13실 관람','레트로 의상을 입고 관내 둘러보기','1층 귀빈관 카페에서 휴식'],
   addr:'福岡市中央区西中洲6-29', hours:'9:00–18:00 (입관 17:50까지) · 월요일 휴관 · 일반 200엔', url:'https://www.fukuokaken-kihinkan.jp/' },
 { id:'mina', area:'TENJIN', ko:'미나 텐진', ja:'ミーナ天神', en:'mina Tenjin', lat:33.593017, lon:130.398389, r:44,
   photo:THF('7/79','Mina Tenjin the view from Tenjin Hashiguchi Intersection Tenjin 4-chōme Chūō-ku Fukuoka 20240916.jpg'),
   desc:'2023년 옆 건물 노스 텐진과 하나로 합쳐 새로 문을 연 대형 상업시설. 규슈 최대 유니클로와 GU, 로프트 등이 있고 지하는 텐진 지하상가와 이어집니다.',
   todo:['1·2층 규슈 최대 유니클로 쇼핑','지하 「미나치카 스트리트」 식당가','텐진 지하상가로 비 맞지 않고 이동'],
   addr:'福岡市中央区天神4-3-8', hours:'1–6F 10:00–20:00 · B1F 7:00–22:00 · 7F 10:00–21:00 · 8F·RF 10:00–22:00 (매장별 상이)' },
 { id:'dgc', area:'TENJIN', ko:'후쿠오카 다이묘 가든 시티', ja:'福岡大名ガーデンシティ', en:'Fukuoka Daimyo Garden City', lat:33.589605, lon:130.394754, r:45,
   photo:THF('7/78','Fukuoka Daimyō Garden City the NE side Daimyo 2-chōme Chūō-ku Fukuoka 20250113.jpg'),
   desc:'옛 다이묘 초등학교 자리에 2023년 문을 연 복합시설. 리츠칼튼 후쿠오카와 오피스, 음식점이 있고, 가운데 「파크」에는 거대한 코마이누 모양 놀이기구와 이벤트 무대가 있습니다.',
   todo:['중앙 파크의 대형 코마이누와 비전 타워 구경','1929년 옛 다이묘 초등학교 교사 둘러보기','겨울 「크리스마스 게이트 파크」 마켓'],
   addr:'福岡市中央区大名2-6-50', hours:'파크 입장 무료 (매장별 상이)' },
 { id:'tbc2', area:'TENJIN', ko:'텐진 비즈니스 센터 Ⅱ', ja:'天神ビジネスセンターⅡ', en:'Tenjin Business Center Ⅱ', lat:33.590943, lon:130.400816, r:35,
   desc:'옛 후쿠오카 시청 북별관 자리에 2026년 6월 완공, 8월 4일 개업한 ‘텐진 빅뱅’ 복합 빌딩. 지하 2층부터 지상 5층까지 뚫린 7층 높이 아트리움 「액셀러리움」이 특징입니다.',
   todo:['규슈 첫 라운지·카페형 대형 서점 「준쿠도 서점」','아트리움 속 토마스 사라세노의 작품 감상','시청 광장·텐진 중앙공원과 연결해 산책'],
   addr:'福岡市中央区天神1丁目', hours:'매장별 상이' },
 { id:'brickcross', area:'TENJIN', ko:'텐진 브릭 크로스', ja:'天神ブリッククロス', en:'TENJIN BRICK CROSS', lat:33.592582, lon:130.400962, r:32,
   photo:THF('6/64','TENJIN BRICK CROSS.jpg'),
   desc:'2025년 완공된 ‘텐진 빅뱅’ 복합 빌딩. 북쪽 18층·남쪽 13층 두 동으로 이루어져 있고, 옆의 아카렌가 문화관과 어울리도록 벽돌 느낌의 외관을 입혔습니다.',
   todo:['벽돌 외관과 아카렌가 문화관이 이어지는 거리 풍경','저층부 매장·음식점 둘러보기','쇼와도리 건너 텐진 중앙공원으로 산책'],
   addr:'福岡市中央区天神1丁目', hours:'매장별 상이' },
 { id:'hulic', area:'TENJIN', ko:'휴릭 스퀘어 후쿠오카 텐진', ja:'ヒューリックスクエア福岡天神', en:'Hulic Square Fukuoka Tenjin', lat:33.590744, lon:130.397593, r:32,
   desc:'2025년 1월 개업한 지상 19층 복합 빌딩으로 지하철 텐진역과 바로 이어집니다. 지하 2층~지상 2층은 상업시설, 10~19층은 「더 게이트 호텔 후쿠오카 by HULIC」입니다.',
   todo:['19층 호텔 로비 라운지 테라스에서 하카타만 전망','저층 음식점·매장 들르기','지하철 텐진역에서 바로 연결'],
   addr:'福岡市中央区天神2丁目', hours:'매장별 상이' },
 { id:'fj', area:'TENJIN', ko:'텐진 스미토모생명 FJ 비즈니스 센터', ja:'天神住友生命FJビジネスセンター', en:'Tenjin Sumitomo Life FJ Business Center', lat:33.590463, lon:130.396320, r:35,
   desc:'2025년 개업한 ‘텐진 빅뱅’ 오피스 빌딩. 북서쪽 둥근 모서리에 층마다 발코니가 둘러진 외관이 특징이며, 지하 2층은 지하철 2번 출구와 가깝습니다.',
   todo:['둥근 모서리 발코니 외관 감상','지하철 텐진역 2번 출구 쪽 지하 연결','휴릭 스퀘어·다이묘 쪽으로 이어 걷기'],
   addr:'福岡市中央区天神2-8-35', hours:'매장별 상이' },
 { id:'sumiyoshi', area:'HAKATA', ko:'스미요시 신사', ja:'住吉神社', en:'Sumiyoshi Shrine', lat:33.585910, lon:130.413610, r:60,
   photo:THF('f/f1','Sumiyoshi-jinja the honden Sumiyoshi 3-chōme Hakata-ku Fukuoka 20241010 155013.jpg'),
   desc:'전국 2,100여 스미요시 신사 가운데 가장 오래된 곳으로 전해지는 치쿠젠국 이치노미야. 1623년에 지은 본전은 ‘스미요시즈쿠리’ 양식의 국가 중요문화재입니다.',
   todo:['스미요시즈쿠리 본전 참배','손을 만지면 힘을 얻는다는 고대 역사상','신목 「이치야마츠」와 노가쿠덴 둘러보기'],
   addr:'福岡市博多区住吉3-1-51', hours:'사무소 9:00–17:00 · 연중무휴', url:'http://chikuzen-sumiyoshi.or.jp/' },
 { id:'sennenmon', area:'HAKATA', ko:'하카타 센넨몬', ja:'博多千年門', en:'Hakata Sennen-no-mon Gate', lat:33.594412, lon:130.417122, r:26,
   photo:THF('4/4a','Hakata Sennen no Mon the distant view of the front side 1001-1 Hakata-eki-mae 1-chōme Hakata-ku Fukuoka 20230907.jpg'),
   desc:'2014년 3월 완공된 하카타 옛 시가지 사찰 거리의 관문. 에도 시대 「츠지노도구치몬」을 본뜬 높이 약 8m의 목조 사각문으로, 문짝에는 다자이후 텐만구가 기증한 천년 녹나무가 쓰였습니다.',
   todo:['편액 「萬年正續」과 하카타오리 무늬 란마 보기','문을 지나 조텐지 거리 돌길 산책','조텐지 석정 등 사찰 거리 둘러보기'],
   addr:'福岡市博多区博多駅前1丁目 (承天寺通り)', hours:'상시 통행' },
];
POIS.forEach(p => { p.pos = geo(p.lat, p.lon); });
// 장소별 분류(공간 라벨·장소 페이지)와 아트 디렉션: [분류, 레이아웃, 배경, 글자, 강조, 보조, 아치형 이미지]
// 색은 건축의 재료·성격에서 가져옴 — 아크로스=숲, 캐널시티=테라코타·곡선, 하카타역=강철·수평, 나카스=밤, 구시다=주홍·절제
const PLACE_ART = {
  parco: ['SHOPPING — FASHION', 'A', '#EDEDEA', '#111315', '#30363B', '#A5A9AC'],
  mitsukoshi: ['DEPARTMENT STORE', 'C', '#E9E6DF', '#1A1A1A', '#6B5B4A', '#B5AA9A'],
  solaria: ['SHOPPING — DINING', 'A', '#E6ECEE', '#13212A', '#2F5D73', '#9DB4BE'],
  one: ['MIXED-USE TOWER', 'B', '#E8E8E6', '#111315', '#5A6268', '#A5A9AC'],
  daimaru: ['DEPARTMENT STORE', 'A', '#EFE9E1', '#241C17', '#7A4B32', '#C2A48D'],
  acros: ['CULTURE — STEP GARDEN', 'B', '#E9EDE3', '#1E2B22', '#4F6B52', '#9DB09A'],
  park: ['PARK', 'E', '#E7ECDD', '#1F2A1D', '#55713F', '#A9B894'],
  yatai: ['STREET FOOD — NIGHT', 'D', '#0E1430', '#F1ECE6', '#FF6B5E', '#F2B356'],
  riverain: ['CULTURE — SHOPPING', 'A', '#EDE7DC', '#2A211C', '#8C5A3C', '#C9AD93'],
  hakataza: ['THEATRE', 'A', '#F0EBE0', '#1E1A17', '#7C1F2B', '#C7A58B'],
  kushida: ['SHRINE', 'E', '#F3EEE2', '#2B2623', '#C8372D', '#6B4A33'],
  canal: ['SHOPPING — ENTERTAINMENT', 'A', '#F0E3D3', '#3A2219', '#B4532F', '#D9A47E', 1],
  jrcity: ['STATION BUILDING', 'C', '#E4E6E7', '#111315', '#30363B', '#A5A9AC'],
  kitte: ['SHOPPING — DINING', 'B', '#EFEFEC', '#111315', '#30363B', '#A5A9AC'],
  station: ['STATION SQUARE', 'C', '#DCDFE1', '#111315', '#30363B', '#8E9498'],
  iwataya: ['DEPARTMENT STORE', 'A', '#EEEBE4', '#1B1B1B', '#3E6B58', '#A8BDB1'],
  cityhall: ['CIVIC — PLAZA', 'C', '#E5E7E4', '#15191B', '#3F5560', '#A3AFB4'],
  kego: ['PARK — SHRINE', 'E', '#ECEDE2', '#22281F', '#4E6B45', '#B5402E'],
  akarenga: ['HERITAGE — BRICK', 'E', '#F1E7DC', '#2D1C17', '#9C3B2B', '#C9A27E'],
  kihinkan: ['HERITAGE — MEIJI', 'E', '#ECEEE9', '#23292B', '#5F7480', '#AAB6BA'],
  mina: ['SHOPPING', 'A', '#EFEFED', '#111315', '#30363B', '#A5A9AC'],
  dgc: ['MIXED-USE — PLAZA', 'B', '#E9ECE4', '#18211B', '#496650', '#A3B5A6'],
  tbc2: ['MIXED-USE TOWER', 'B', '#E6E8EA', '#111315', '#4A555C', '#A5A9AC'],
  brickcross: ['OFFICE — RETAIL', 'A', '#F0E6DC', '#2B1C16', '#A0492F', '#CFA88E'],
  hulic: ['HOTEL — RETAIL', 'B', '#EAE8E3', '#161514', '#5B5346', '#B3AB9C'],
  fj: ['OFFICE TOWER', 'C', '#E6E7E8', '#111315', '#3A4248', '#A5A9AC'],
  sumiyoshi: ['SHRINE', 'E', '#F2EEE3', '#29241F', '#B5402E', '#5C6B4A'],
  sennenmon: ['GATE — HERITAGE', 'E', '#EFE8DA', '#2A211A', '#7A5233', '#B79C7E'],
};
POIS.forEach((p, i) => { const a = PLACE_ART[p.id] || ['PLACE', 'A', '#F2F2EF', '#111315', '#30363B', '#A5A9AC']; p.cat = a[0]; p.no = i + 1; p.art = { layout: a[1], bg: a[2], ink: a[3], acc: a[4], sub: a[5], arch: a[6] ? 1 : 0 }; });

const AREAS = [
  { en:'TENJIN', ja:'天神', test: lon => lon < 130.4045 },
  { en:'NAKASU', ja:'中洲', test: lon => lon < 130.4140 },
  { en:'HAKATA', ja:'博多', test: () => true },
];

// ------------------------------------------------------------ renderer / scene
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.8, 9000);
scene.fog = new THREE.Fog(0xc9d3dc, 600, 2600);

// sky dome
const skyUniforms = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bot: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() }, cloudCol: { value: new THREE.Color(1, 1, 1) }, cloudAmt: { value: .45 }, sTime: { value: 0 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
  vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position.z = gl_Position.w; }`,
  fragmentShader: `uniform vec3 top,mid,bot,sunDir,sunCol,cloudCol; uniform float cloudAmt, sTime; varying vec3 vP;
    float hs(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hs(i), hs(i+vec2(1,0)), f.x), mix(hs(i+vec2(0,1)), hs(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ float a = .5, r = 0.; for (int i = 0; i < 5; i++) { r += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= .5; } return r; }
    void main(){ vec3 d = normalize(vP); float h=d.y; vec3 c = h>0. ? mix(mid, top, pow(clamp(h,0.,1.),.55)) : mix(mid, bot, clamp(-h*6.,0.,1.));
      float s = max(dot(d, normalize(sunDir)),0.); c += sunCol*(pow(s,600.)*2.5 + pow(s,8.)*.25);
      if (h > 0.0) { vec2 p = d.xz / (h + .12) * 1.6 + vec2(sTime * .004, sTime * .0015);
        float n = fbm(p) * .75 + fbm(p * 3.1 + 4.0) * .25;
        float cl = smoothstep(1.0 - cloudAmt, 1.0 - cloudAmt + .28, n) * smoothstep(.0, .18, h);
        vec3 cc = cloudCol * (.82 + .3 * fbm(p * 2.0 + 7.0)) + sunCol * pow(s, 6.) * .25;
        c = mix(c, cc, cl * .92); }
      gl_FragColor = vec4(c,1.); }`
}));
sky.renderOrder = -1;
scene.add(sky);

const hemi = new THREE.HemisphereLight(0xdfe8f2, 0x4a4438, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 10, far: 900 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
scene.add(sun, sun.target);

// ------------------------------------------------------------ procedural textures (canvas → DataTexture)
// 건물 외벽: 8가지 스타일 × 2변형 모듈(1베이×1층)을 아틀라스로 굽는다. RGB=알베도, A=유리/간판 마스크
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) ^ Math.imul(s ^ (s >>> 13), 3266489917), (s ^= s >>> 16) >>> 0) / 4294967296); }
function hex2rgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function shade(h, k) { const c = hex2rgb(h); return '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join(''); }
const JP_SIGNS = ['カフェ', 'ラーメン', '薬局', '書店', '居酒屋', 'BAR', '焼肉', '歯科', 'メガネ', 'うどん', '寿司', 'ホテル', '不動産', '美容室', 'もつ鍋', '屋台', '珈琲', 'BOOKS', 'DRUG', '花屋', 'パン', '餃子', '天ぷら', 'CAFE'];
function drawer(g, mode, S, W, H, seed) {
  const R = rng(seed);
  const px = S / W, py = S / H;
  const col = (a, h, m) => mode === 'a' ? a : mode === 'h' ? `rgb(${h * 255 | 0},${h * 255 | 0},${h * 255 | 0})` : `rgb(${m * 255 | 0},${m * 255 | 0},${m * 255 | 0})`;
  const D = {
    R, mode,
    rect(x, y, w, h, a, hh = .5, m = 0) { g.fillStyle = col(a, hh, m); g.fillRect(x * px, y * py, w * px + .5, h * py + .5); },
    glass(x, y, w, h, top = '#3d5466', bot = '#6c8597', m = 1) {
      if (mode === 'a') { const gr = g.createLinearGradient(0, y * py, 0, (y + h) * py); gr.addColorStop(0, top); gr.addColorStop(.55, shade(bot, .9)); gr.addColorStop(1, shade(top, 1.15)); g.fillStyle = gr; }
      else g.fillStyle = col('', .35, m);
      g.fillRect(x * px, y * py, w * px + .5, h * py + .5);
      if (mode === 'a') { const gs = g.createLinearGradient(0, (y + h * .5) * py, 0, (y + h) * py); gs.addColorStop(0, 'rgba(20,24,30,0)'); gs.addColorStop(1, 'rgba(20,24,30,.3)'); g.fillStyle = gs; g.fillRect(x * px, (y + h * .5) * py, w * px, h * .5 * py); } // 실내 그림자
    },
    interior(x, y, w, h, kind, m = .82) { // 유리 너머 실내(원근·조명·진열대·사람)
      if (mode === 'a') {
        g.save(); g.beginPath(); g.rect(x * px, y * py, w * px, h * py); g.clip(); g.translate(x * px, y * py); g.scale(w * px / 512, h * py / 400);
        sfDrawInterior(g, kind, R, false);
        const rg = g.createLinearGradient(0, 0, 512, 400); rg.addColorStop(0, 'rgba(255,255,255,.16)'); rg.addColorStop(.4, 'rgba(255,255,255,.02)'); rg.addColorStop(.6, 'rgba(255,255,255,.12)'); rg.addColorStop(1, 'rgba(255,255,255,.03)'); g.fillStyle = rg; g.fillRect(0, 0, 512, 400);
        g.restore();
      } else { g.fillStyle = col('', .35, m); g.fillRect(x * px, y * py, w * px + .5, h * py + .5); }
    },
    tiles(x, y, w, h, tw, th, base, grout, jit = .06, stagger = false) {
      D.rect(x, y, w, h, grout, .3, 0);
      const gw = .008;
      let row = 0;
      for (let ty = y; ty < y + h; ty += th, row++) for (let tx = x - (stagger && row % 2 ? tw / 2 : 0); tx < x + w; tx += tw) {
        const k = 1 + (R() - .5) * 2 * jit;
        const x0 = Math.max(x, tx + gw), x1 = Math.min(x + w, tx + tw - gw);
        if (x1 > x0) D.rect(x0, ty + gw, x1 - x0, Math.min(th - 2 * gw, y + h - ty - gw), shade(base, k), .55 + (R() - .5) * .06, 0);
      }
    },
    blinds(x, y, w, h, c = '#d9dad5', step = .07) { for (let t = y; t < y + h; t += step) D.rect(x, t, w, step * .62, shade(c, .92 + R() * .1), .45, .55); },
    ac(x, y) { D.rect(x, y, .78, .56, '#e4e4de', .8, 0); D.rect(x + .04, y + .04, .7, .48, '#d8d8d1', .75, 0); if (mode !== 'm') { g.fillStyle = col('#7c8183', .55, 0); g.beginPath(); g.arc((x + .27) * px, (y + .28) * py, .19 * px, 0, 7); g.fill(); g.fillStyle = col('#a5a9aa', .62, 0); g.beginPath(); g.arc((x + .27) * px, (y + .28) * py, .06 * px, 0, 7); g.fill(); } },
    text(str, x, y, size, color, weight = 700, h = .7, m = .5, font = '"Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif') {
      g.fillStyle = col(color, h, m); g.font = `${weight} ${size * py}px ${font}`; g.textBaseline = 'middle'; g.fillText(str, x * px, y * py);
    },
  };
  return D;
}
// 스타일 정의: W,H(m) 모듈 크기 / draw(D, variant)
const FACADE_STYLES = [
  { W: 3.2, H: 3.8, tint: .07, draw(D, v) { // 0 유리 커튼월
    D.rect(0, 0, 3.2, 3.8, '#1c2731', .5, .2);
    D.glass(0, 0, 3.2, 2.9, '#3a5367', '#7896aa');
    if (v) D.blinds(0, 0, 1.6, 1.7);
    D.rect(0, 2.9, 3.2, .9, '#22303b', .45, .15);
    for (const x of [0, 1.6]) D.rect(x - .035, 0, .07, 3.8, '#b5bcc2', .85, 0);
    D.rect(0, 2.88, 3.2, .06, '#aab1b7', .85, 0); D.rect(0, 0, 3.2, .035, '#aab1b7', .85, 0);
  } },
  { W: 3.6, H: 3.8, tint: .08, draw(D, v) { // 1 리본창 오피스
    D.rect(0, 0, 3.6, 3.8, '#cbcbc5', .6, 0);
    for (let y = 2.75; y < 3.8; y += .35) D.rect(0, y, 3.6, .012, '#a9a9a3', .45, 0);
    D.glass(0, .45, 3.6, 2.2);
    if (v) D.blinds(1.8, .45, 1.8, 1.1);
    for (const x of [0, 1.8]) D.rect(x - .03, .45, .06, 2.2, '#8f959a', .8, 0);
    D.rect(0, 2.65, 3.6, .05, '#6e7072', .9, 0); D.rect(0, .43, 3.6, .03, '#8f959a', .8, 0);
  } },
  { W: 3.4, H: 3.3, tint: .1, draw(D, v) { // 2 타일 외벽 + 창
    D.tiles(0, 0, 3.4, 3.3, .095, .045, '#d6c4a2', '#b3a68e', .05);
    D.rect(.85, .65, 1.7, 1.6, '#6c665c', .2, 0);
    D.rect(.9, .7, 1.6, 1.5, '#a5aaad', .55, 0);
    D.glass(.95, .75, 1.5, 1.4);
    if (v) D.rect(.95, .75, .55, 1.4, '#e6d9bf', .4, .62);
    D.rect(1.68, .75, .04, 1.4, '#a5aaad', .6, 0);
    D.rect(.82, 2.2, 1.76, .07, '#cbc5b9', .8, 0);
  } },
  { W: 3.6, H: 3.0, tint: .06, draw(D, v) { // 3 맨션 발코니
    D.rect(0, 0, 3.6, 3.0, '#e4e0d8', .5, 0);
    D.rect(.3, .3, 3.0, 2.2, '#b2b6b8', .55, 0);
    D.glass(.35, .35, 2.9, 2.1, '#46586a', '#7b8f9e');
    if (v) D.rect(.35, .35, .9, 2.1, '#efe6d2', .45, .6);
    D.rect(1.78, .35, .05, 2.1, '#b2b6b8', .6, 0);
    if (v) D.ac(2.55, 1.3);
    D.rect(0, 1.85, 3.6, 1.15, '#bcc5c8', .8, .1);
    for (let x = 0; x < 3.6; x += .12) D.rect(x, 1.9, .015, 1.05, '#aab3b6', .82, .1);
    D.rect(0, 1.83, 3.6, .07, '#959b9e', 1, 0);
    D.rect(0, 0, 3.6, .24, '#d8d4cb', .95, 0); D.rect(0, .24, 3.6, .07, '#9c978f', .4, 0);
    D.rect(0, 2.94, 3.6, .06, '#c9c5bc', .9, 0);
  } },
  { W: 4.0, H: 3.6, tint: .06, draw(D, v) { // 4 노출 콘크리트 프레임
    D.rect(0, 0, 4, 3.6, '#a8a49c', .9, 0);
    for (let i = 0; i < 12; i++) D.rect(D.R() * 3.9, D.R() * 3.5, .03, .03, '#8d8a83', .8, 0);
    D.rect(.35, .5, 3.3, 2.55, '#56534e', .1, 0);
    D.glass(.45, .6, 3.1, 2.35, '#334656', '#64798a');
    if (v) D.blinds(.45, .6, 3.1, 1.3, '#c9ccc9');
    for (const x of [1.45, 2.5]) D.rect(x, .6, .05, 2.35, '#3b3e42', .3, 0);
    D.rect(.45, .58, 3.1, .04, '#3b3e42', .3, 0);
  } },
  { W: 2.8, H: 3.0, tint: .05, draw(D, v) { // 5 흰 도장 소형 건물
    D.rect(0, 0, 2.8, 3.0, '#ebe6db', .6, 0);
    for (let i = 0; i < 40; i++) D.rect(D.R() * 2.7, D.R() * 2.9, .1 + D.R() * .2, .02, '#dcd6c9', .58, 0);
    D.rect(.45, .62, 1.9, .1, '#8e9296', .9, 0);
    D.rect(.48, .72, 1.84, 1.36, '#c3c7c9', .55, 0);
    D.glass(.52, .76, 1.76, 1.28);
    D.rect(1.38, .76, .04, 1.28, '#c3c7c9', .6, 0);
    D.rect(.45, 2.08, 1.9, .06, '#d2ccc0', .8, 0);
    D.rect(.12, 0, .07, 3, '#b9b4a9', .85, 0);
    if (v) D.ac(1.9, 2.3);
  } },
  { W: 3.0, H: 3.8, tint: .05, draw(D, v) { // 6 다크 석재 + 수직 핀
    D.rect(0, 0, 3, 3.8, '#47494c', .55, 0);
    for (let i = 0; i < 160; i++) D.rect(D.R() * 3, D.R() * 3.8, .015, .015, D.R() > .5 ? '#5a5c60' : '#3a3b3e', .55, 0);
    D.glass(.25, .3, 1.25, 3.0, '#2f3f4c', '#5b7183'); D.glass(1.75, .3, 1.25, 3.0, '#2f3f4c', '#5b7183');
    if (v) D.rect(1.75, 1.5, 1.25, 1.8, '#c8b597', .4, .9);
    D.rect(0, 3.3, 3, .5, '#3c3d40', .5, 0);
    for (const x of [0, 1.5]) { D.rect(x, 0, .25, 3.8, '#606266', 1, 0); D.rect(x + .2, 0, .05, 3.8, '#3a3b3e', .7, 0); }
  } },
  { W: 3.2, H: 3.2, tint: .08, draw(D, v) { // 7 갈색 벽돌타일
    D.tiles(0, 0, 3.2, 3.2, .227, .06, '#8b5b44', '#bdb0a0', .09, true);
    D.rect(.75, .58, 1.7, .12, '#6c4636', .7, 0);
    D.rect(.8, .7, 1.6, 1.6, '#3f4246', .35, 0);
    D.glass(.85, .75, 1.5, 1.5);
    if (v) D.rect(1.6, .75, .75, 1.5, '#e9dcc2', .4, .6);
    D.rect(1.58, .75, .04, 1.5, '#3f4246', .4, 0);
    D.rect(.75, 2.3, 1.7, .07, '#a28d7c', .8, 0);
  } },
];
// 1층 상가: 6m × 4.5m
const SHOP_STYLES = [
  (D, k) => { // 유리 상점 + 간판
    D.rect(0, 0, 6, 4.5, '#2a2c2f', .6, 0);
    const sc = ['#2a2d31', '#34383d', '#23262a', '#3a3632', '#2c3036'][k % 5];
    D.rect(0, 0, 6, 1.05, sc, .85, .5);
    const tc = ['#1d1d1d', '#f4f1e8', '#f4f1e8', '#e8d9a8', '#202020'][k % 5];
    D.interior(.15, 1.25, 5.7, 2.95, k === 0 ? 4 : 1);
    for (let x = .15; x < 6; x += 1.425) D.rect(x - .04, 1.25, .08, 2.95, '#1d1f22', .8, 0);
    D.rect(0, 4.2, 6, .3, '#3a3c3f', .7, 0);
  },
  (D, k) => { // 어닝 + 유리
    D.rect(0, 0, 6, 4.5, '#d9d2c4', .6, 0);
    D.interior(.3, 1.5, 5.4, 2.7, k === 1 ? 3 : 5);
    for (let x = .3; x < 6; x += 1.8) D.rect(x - .03, 1.5, .06, 2.7, '#55595d', .8, 0);
    const c = ['#7d2b2b', '#2f5d50', '#2b3f6b', '#5e4a2f'][k % 4];
    for (let x = 0; x < 6; x += .5) D.rect(x, .55, .25, .85, c, .9, 0), D.rect(x + .25, .55, .25, .85, '#efe9dc', .9, 0);
    D.rect(0, 1.38, 6, .1, shade(c, .7), .95, 0);
    D.rect(0, 0, 6, .5, '#e9e4d8', .7, .5);
    D.rect(0, 4.2, 6, .3, '#5b5d60', .7, 0);
  },
  (D, k) => { // 셔터 반쯤 + 출입구
    D.tiles(0, 0, 6, 4.5, .3, .15, '#9a948a', '#7d786f', .05);
    D.rect(.3, 1.0, 3.4, 3.5, '#9fa3a6', .6, 0);
    for (let y = 1.0; y < 4.5; y += .09) D.rect(.3, y, 3.4, .03, '#7f8386', .45, 0);
    D.interior(4.1, 1.4, 1.6, 2.8, k === 2 ? 2 : 7);
    D.rect(4.86, 1.4, .06, 2.8, '#2d2f32', .8, 0);
    D.rect(0, 0, 6, .9, '#20252b', .85, .5);
  },
  (D, k) => { // 편의점형 (브랜드 없음)
    D.rect(0, 0, 6, 4.5, '#f4f4f1', .6, 0);
    const c = ['#1f6fb2', '#2d9a4a', '#e2611f'][k % 3];
    D.rect(0, .55, 6, .25, c, .9, .5); D.rect(0, .8, 6, .12, '#e23a33', .9, .5);
    D.interior(.2, 1.15, 5.6, 3.05, 0);
    for (let x = .2; x < 6; x += 1.4) D.rect(x - .04, 1.15, .08, 3.05, '#b9bdc0', .8, 0);
    D.rect(0, 4.2, 6, .3, '#8a8d90', .7, 0);
  },
];
function bakeAtlas(cols, rows, cell, slots) {
  const Wpx = cols * cell, Hpx = rows * cell;
  const C = {}; for (const md of ['a', 'h', 'm']) { const c = document.createElement('canvas'); c.width = Wpx; c.height = Hpx; C[md] = c.getContext('2d', { willReadFrequently: true }); }
  slots.forEach((s, i) => {
    const ox = (i % cols) * cell, oy = Math.floor(i / cols) * cell;
    for (const md of ['a', 'h', 'm']) { const g = C[md]; g.save(); g.translate(ox, oy); g.beginPath(); g.rect(0, 0, cell, cell); g.clip(); s.draw(drawer(g, md, cell, s.W, s.H, 1000 + i * 77)); g.restore(); }
  });
  const A = C.a.getImageData(0, 0, Wpx, Hpx).data, Hh = C.h.getImageData(0, 0, Wpx, Hpx).data, M = C.m.getImageData(0, 0, Wpx, Hpx).data;
  const alb = new Uint8Array(Wpx * Hpx * 4), nrm = new Uint8Array(Wpx * Hpx * 4);
  const R = rng(7);
  // 컬럼별 얼룩(빗물 자국)
  const streak = new Float32Array(Wpx); for (let x = 0; x < Wpx; x++) streak[x] = R();
  for (let x = 1; x < Wpx - 1; x++) streak[x] = (streak[x - 1] + streak[x] + streak[x + 1]) / 3;
  for (let y = 0; y < Hpx; y++) for (let x = 0; x < Wpx; x++) {
    const i = (y * Wpx + x) * 4, m = M[i] / 255;
    const grain = .93 + R() * .1;
    const dirt = 1 - (1 - m) * .07 * Math.max(0, streak[x] - .45) * 3 * ((y % cell) / cell);
    for (let k = 0; k < 3; k++) alb[i + k] = Math.min(255, A[i + k] * (m > .7 ? 1 : grain) * dirt);
    alb[i + 3] = M[i];
    const hx = (Hh[(y * Wpx + Math.min(Wpx - 1, x + 1)) * 4] - Hh[(y * Wpx + Math.max(0, x - 1)) * 4]) / 255;
    const hy = (Hh[(Math.min(Hpx - 1, y + 1) * Wpx + x) * 4] - Hh[(Math.max(0, y - 1) * Wpx + x) * 4]) / 255;
    const s = 3.2, nx = -hx * s, ny = hy * s, inv = 1 / Math.hypot(nx, ny, 1);
    nrm[i] = (nx * inv * .5 + .5) * 255; nrm[i + 1] = (ny * inv * .5 + .5) * 255; nrm[i + 2] = (inv * .5 + .5) * 255; nrm[i + 3] = 255;
  }
  const mk = (data, srgb) => { const t = new THREE.DataTexture(data, Wpx, Hpx, THREE.RGBAFormat); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 8; t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; };
  return { map: mk(alb, true), normal: mk(nrm, false) };
}
// 바닥 재질 (반복 텍스처)
function bakeTile(size, fn, srgb = true) {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); fn(g, size, rng(size * 13 + fn.length));
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
function speckle(g, S, R, n, cols, rmax = 2) { for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; const r = .5 + R() * rmax; g.fillRect(R() * S, R() * S, r, r); } }
const TEX = {};
function buildTextures() {
  const fac = []; FACADE_STYLES.forEach(s => { fac.push({ W: s.W, H: s.H, draw: D => s.draw(D, 0) }, { W: s.W, H: s.H, draw: D => s.draw(D, 1) }); });
  TEX.facade = bakeAtlas(4, 4, 512, fac);
  const shops = []; for (let k = 0; k < 8; k++) shops.push({ W: 6, H: 4.5, draw: D => SHOP_STYLES[k % 4](D, k + (k >> 2) * 2) });
  TEX.shop = bakeAtlas(4, 2, 512, shops);
  TEX.sfInt = sfInteriorAtlas(false);
  TEX.asphalt = bakeTile(1024, (g, S, R) => { // 4m
    g.fillStyle = '#4a4c4f'; g.fillRect(0, 0, S, S);
    speckle(g, S, R, 60000, ['#3d3f42', '#57595c', '#606366', '#45474a', '#6b6c6e'], 2.2);
    g.globalAlpha = .025; for (let i = 0; i < 30; i++) { g.fillStyle = R() > .5 ? '#000' : '#888'; g.beginPath(); g.ellipse(R() * S, R() * S, 40 + R() * 120, 20 + R() * 80, R() * 3, 0, 7); g.fill(); } g.globalAlpha = 1;
    g.strokeStyle = 'rgba(25,26,28,.5)'; g.lineWidth = 1.5; for (let i = 0; i < 5; i++) { g.beginPath(); let x = R() * S, y = R() * S; g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += (R() - .5) * 60; y += (R() - .5) * 60; g.lineTo(x, y); } g.stroke(); }
  });
  TEX.paver = bakeTile(512, (g, S, R) => { // 2.4m, 30cm 보도블록
    g.fillStyle = '#8f8c86'; g.fillRect(0, 0, S, S);
    const n = 8, t = S / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = .9 + R() * .16; const b = [168, 163, 154].map(v => v * k | 0); g.fillStyle = `rgb(${b})`; g.fillRect(x * t + 1.5, y * t + 1.5, t - 3, t - 3); }
    speckle(g, S, R, 9000, ['rgba(0,0,0,.08)', 'rgba(255,255,255,.06)'], 1.5);
  });
  TEX.concrete = bakeTile(512, (g, S, R) => { // 6m
    g.fillStyle = '#8d8b86'; g.fillRect(0, 0, S, S);
    speckle(g, S, R, 30000, ['#83817c', '#979590', '#7c7a75'], 1.6);
    g.globalAlpha = .03; for (let i = 0; i < 20; i++) { g.fillStyle = R() > .5 ? '#000' : '#fff'; g.beginPath(); g.ellipse(R() * S, R() * S, 30 + R() * 90, 20 + R() * 60, R() * 3, 0, 7); g.fill(); } g.globalAlpha = 1;
    g.fillStyle = 'rgba(60,58,55,.6)'; g.fillRect(0, 0, S, 2); g.fillRect(0, 0, 2, S);
  });
  TEX.grass = bakeTile(512, (g, S, R) => { // 3m
    g.fillStyle = '#56713d'; g.fillRect(0, 0, S, S);
    speckle(g, S, R, 40000, ['#4b6534', '#628046', '#6f8c4e', '#41592d', '#7a9256'], 2.4);
  });
}

// ------------------------------------------------------------ facade material (텍스처 맵핑)
// PLATEAU LOD2 실제 형태에 벽면 접선 기준 UV를 만들어 외벽 아틀라스를 입힌다. 1층(0~4.5m)은 상가, 지붕은 콘크리트.
// 건물 아래로 도로가 지나가는 곳(캐널시티 연결동 등): [ax, az, bx, bz, 반폭, 통로 높이] — PLATEAU는 바닥까지 막힌 덩어리라 통로를 뚫음
const UNDERPASS = [
  [-471.3, -162.9, -456.7, -156.1, 8.6, 4.6, -1], // 캐널시티 2층 연결동 밑 도로 — 연결동(PLATEAU 덩어리)은 숨김, 터널 천장 구조물은 만들지 않음(컷 전용)
  [-364.7, -20.3, -380.8, -29.9, 6.4, 4.8, -1], // (아래 고가 구조물 컷에 포함 — 천장 슬래브 없이 컷만)
  // 하카타강 동쪽 남북 고가(폭 7m·높이 11.4m) — PLATEAU가 바닥까지 막힌 벽으로 만들어 도로를 가로막음 → 9m 아래를 걷어내 상판만 남김
  [-372.5, -52, -370, -18, 5.2, 9, -1], [-370, -18, -367, 12, 5.2, 9, -1], [-367, 12, -363, 52, 5.2, 9, -1], [-363, 52, -361.6, 76, 5.2, 9, -1],
  // 구시다 신사: OSM 실측 건물 외곽(OBB)만 PLATEAU 상자 제거 → buildKushida()가 실제 배치로 모델링
  [-358.56, 158.69, -395.34, 178.37, 15.61, 22, -1], [-396.54, 136.94, -424.14, 153.74, 6.69, 16, -1], [-421.40, 187.37, -415.60, 197.23, 5.15, 22, -1], [-404.59, 193.10, -400.25, 190.78, 2.68, 12, -1], [-368.89, 122.93, -380.21, 119.85, 1.56, 12, -1], [-389.36, 225.39, -385.24, 231.81, 3.88, 12, -1], [-333.51, 184.54, -327.95, 189.98, 3.76, 12, -1], [-372.70, 143.98, -383.50, 149.62, 2.30, 20, -1],
];
const cutA = Array.from({ length: 16 }, (_, i) => UNDERPASS[i] ? new THREE.Vector4(UNDERPASS[i][0], UNDERPASS[i][1], UNDERPASS[i][2], UNDERPASS[i][3]) : new THREE.Vector4());
const cutB = Array.from({ length: 16 }, (_, i) => UNDERPASS[i] ? new THREE.Vector2(UNDERPASS[i][4], UNDERPASS[i][5]) : new THREE.Vector2(0, 0));
function inUnderpass(x, y, z) {
  for (const u of UNDERPASS) { if (y >= u[5]) continue; const bx = u[2] - u[0], bz = u[3] - u[1], px = x - u[0], pz = z - u[1]; const L = Math.hypot(bx, bz), al = (px * bx + pz * bz) / L, pp = Math.abs(px * bz - pz * bx) / L; if (al > -.6 && al < L + .6 && pp < u[4]) return true; }
  return false;
}
const facadeUniforms = { uNight: { value: 0 }, uNeon: { value: new THREE.Vector4() }, uTime: { value: 0 }, uTop: { value: 1e5 } };
const googleCut = { value: -1e5 };
const lmStyles = { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, 0, 0)) };
const LM_IDS = ['acros', 'canal', 'kushida', 'hakataza', 'jrcity', 'riverain', 'parco', 'mitsukoshi', 'solaria', 'kitte'];
const lmZones = { value: Array.from({ length: 10 }, () => new THREE.Vector4(0, 0, 0, 0)) }; // 랜드마크: 실사 데이터를 지면까지 그대로 사용
{ // 나카스 네온 구역 (로컬 좌표 박스)
  const a = geo(33.5958, 130.4038), b = geo(33.5895, 130.4092);
  facadeUniforms.uNeon.value.set(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z));
}
buildTextures();
const SW_GLSL = FACADE_STYLES.map(s => `vec2(${s.W.toFixed(2)},${s.H.toFixed(2)})`).join(',');
let facadeSeed = 0;
const ROOM_GLSL = `
vec3 sRGBl(vec3 c){ return pow(c, vec3(2.2)); }
void roomCols(int k, out vec3 w, out vec3 f, out vec3 c){
  if (k == 0) { c = vec3(.96,.96,.97); w = vec3(.93,.94,.95); f = vec3(.85,.86,.86); }
  else if (k == 1) { c = vec3(.23,.16,.12); w = vec3(.66,.47,.3); f = vec3(.42,.29,.2); }
  else if (k == 2) { c = vec3(.08,.05,.04); w = vec3(.23,.13,.09); f = vec3(.14,.08,.06); }
  else if (k == 3) { c = vec3(.91,.86,.8); w = vec3(.79,.65,.49); f = vec3(.6,.45,.32); }
  else if (k == 4) { c = vec3(.98,.98,.98); w = vec3(.95,.94,.93); f = vec3(.85,.82,.79); }
  else if (k == 5) { c = vec3(.94,.94,.93); w = vec3(.9,.89,.87); f = vec3(.81,.8,.77); }
  else if (k == 6) { c = vec3(.95,.95,.96); w = vec3(.87,.89,.9); f = vec3(.79,.81,.82); }
  else { c = vec3(.16,.15,.13); w = vec3(.35,.31,.28); f = vec3(.23,.2,.18); }
  w = sRGBl(w); f = sRGBl(f); c = sRGBl(c);
}
vec3 roomShade(vec3 ro, vec3 rd, vec3 rsz, float kind, float flip, sampler2D tex){
  vec3 inv = 1.0 / max(abs(rd), vec3(1e-4));
  float tx = (rd.x > 0.0 ? rsz.x - ro.x : ro.x) * inv.x;
  float ty = (rd.y > 0.0 ? rsz.y - ro.y : ro.y) * inv.y;
  float tz = rsz.z * inv.z;
  float t = min(min(tx, ty), tz);
  vec3 p = ro + rd * t;
  int k = int(kind + .5); vec3 cW, cF, cC; roomCols(k, cW, cF, cC);
  vec3 col;
  if (t == tz) {
    vec2 q = vec2(clamp(p.x / rsz.x, 0., 1.), clamp(p.y / rsz.y, 0., 1.)); if (flip > .5) q.x = 1.0 - q.x;
    vec2 uv = vec2(mod(kind, 4.0) * .25 + (.02 + q.x * .96) * .25, floor(kind / 4.0) * .5 + (.12 + (1.0 - q.y) * .8) * .5);
    col = texture2D(tex, uv).rgb;
  } else if (t == ty) {
    if (rd.y < 0.0) { vec2 g = fract(p.xz / .6); col = cF * (.9 + .1 * step(.04, g.x) * step(.04, g.y)); }
    else { col = cC * .9; float L = step(fract(p.z / 1.3), .14) * step(.12, fract(p.x / 1.8)) * step(fract(p.x / 1.8), .88); col = mix(col, vec3(1.6, 1.52, 1.35), L); }
  } else {
    col = cW * .82; { float pz = fract(p.z / 1.6), py = p.y; if (k != 0 && k != 5 && k != 4 && pz > .25 && pz < .75 && py > 1.2 && py < 2.0) col = mix(col, sRGBl(vec3(.85, .8, .7)) * (k == 2 ? .5 : 1.0), .8); if (py < .9) col *= .7; }
    if (k == 0 || k == 5 || k == 4) { float band = step(.62, fract(p.y / .42)) * step(p.y, 1.95) * step(.25, p.y); float h = fract(sin(floor(p.z * 5.0) * 12.9898 + floor(p.y / .42) * 78.233) * 43758.5); col = mix(col, sRGBl(vec3(.35 + .6 * h, .3 + .5 * fract(h * 7.1), .3 + .55 * fract(h * 3.3))), band * .8); }
  }
  float dz = clamp(p.z / rsz.z, 0.0, 1.0);
  // 실내 집기 레이어(시점에 따라 깊이감): 진열대·테이블·카운터·사람 실루엣
  for (int L = 0; L < 2; L++) {
    float zl = rsz.z * (L == 0 ? .3 : .58);
    float tl = zl / max(rd.z, 1e-4);
    if (tl >= t) continue;
    vec3 q = ro + rd * tl; if (q.x < 0.0 || q.x > rsz.x) continue;
    float cx = q.x / 1.5, ci = floor(cx), fx = fract(cx);
    float hsh = fract(sin(ci * 91.7 + float(L) * 13.1 + kind * 7.3) * 43758.5);
    float hgt = 0.0; vec3 fc = vec3(.3);
    if (k == 0 || k == 5) { if (L == 1 && fx > .1 && fx < .9) { hgt = 1.45; float row = floor(q.y / .32); float hh = fract(sin(floor(q.x * 6.0) * 12.9 + row * 7.7) * 4375.5); fc = step(.18, fract(q.y / .32)) > .5 ? sRGBl(vec3(.3 + .65 * hh, .25 + .6 * fract(hh * 5.3), .25 + .6 * fract(hh * 9.1))) : vec3(.55); } }
    else if (k == 4) { if (L == 1 && fx > .15 && fx < .85) { hgt = 1.55; fc = sRGBl(vec3(.2 + .6 * hsh, .2 + .4 * fract(hsh * 3.0), .25 + .5 * fract(hsh * 7.0))); } }
    else if (k == 1 || k == 3) { if (L == 1 && fx > .2 && fx < .8) { hgt = .74; fc = k == 1 ? vec3(.22, .13, .08) : vec3(.3, .2, .12); } if (L == 0 && hsh > .55 && abs(fx - .5) < .12) { hgt = 1.35 + .15 * hsh; fc = vec3(.05, .05, .06) + .1 * hsh; } }
    else if (k == 2 || k == 6) { if (L == 1) { hgt = 1.05; fc = k == 2 ? vec3(.12, .06, .03) : vec3(.45, .5, .55); } if (L == 0 && hsh > .6 && abs(fx - .5) < .1) { hgt = 1.3; fc = vec3(.03); } }
    else { if (L == 1 && fx > .1 && fx < .9 && hsh > .4) { hgt = .8; fc = vec3(.2, .16, .12); } }
    if (q.y < hgt) { col = fc * mix(1.1, .7, q.y < hgt - .05 ? 0.0 : 1.0) * (.75 + .25 * (1.0 - float(L) * .3)); dz = zl / rsz.z; break; }
  }
  return col * mix(1.0, .62, dz);
}`;
function makeFacadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85, metalness: 0, side: THREE.DoubleSide });
  const seed = (facadeSeed++ * 0.6180339) % 1 * 100;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uNight: facadeUniforms.uNight, uNeon: facadeUniforms.uNeon, uTop: facadeUniforms.uTop, uLM: lmZones, uLMS: lmStyles, uCutA: { value: cutA }, uCutB: { value: cutB }, uSeed: { value: seed },
      tFac: { value: TEX.facade.map }, tFacN: { value: TEX.facade.normal }, tShop: { value: TEX.shop.map }, tShopN: { value: TEX.shop.normal }, tRoof: { value: TEX.concrete }, tSfInt: { value: TEX.sfInt } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _batchid;\nattribute float aBH;\nvarying vec3 vWPos;\nvarying vec3 vWNrm0;\nvarying float vBidV;\nvarying float vBH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvWNrm0 = normalize(mat3(modelMatrix) * normal);\nvBidV = _batchid;\nvBH = aBH;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight; uniform float uSeed; uniform vec4 uNeon; uniform float uTop; uniform vec4 uLM[10]; uniform vec4 uLMS[12]; uniform vec4 uCutA[16]; uniform vec2 uCutB[16];
uniform sampler2D tFac, tFacN, tShop, tShopN, tRoof, tSfInt;
${ROOM_GLSL}
vec3 fIntC = vec3(0.0);
varying vec3 vWPos; varying vec3 vWNrm0; vec3 vWNrm; varying float vBidV; float vBid; varying float vBH;
// 해시: sin 기반 해시는 GPU마다 큰 인수에서 정밀도가 달라(특히 Windows/D3D) 픽셀마다 값이 튀어 '그레인'처럼 보였음 → 산술 해시로 교체
float h11(float n){ n = fract(n * .1031 + uSeed * .0137); n *= n + 33.33; n *= n + n; return fract(n); }
float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnz(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y), mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm3(vec3 p){ return vnz(p) * .5 + vnz(p * 2.1) * .3 + vnz(p * 4.3) * .2; }
const vec2 SW[8] = vec2[8](${SW_GLSL});
const int ST_HI[4] = int[4](0, 1, 6, 0); const int ST_MID[6] = int[6](1, 2, 3, 4, 7, 6); const int ST_LO[5] = int[5](2, 3, 5, 5, 7);
float fGlass = 0.0, fSign = 0.0, fWall = 0.0, fLit = 0.0, fShop = 0.0; vec3 fNrmT = vec3(0.,0.,1.); vec2 fTan = vec2(1.,0.);`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vBid = floor(vBidV + .5); // 보간 오차(36.99998 등)로 건물 번호가 픽셀마다 달라지지 않게 정수로 고정
  vWNrm = gl_FrontFacing ? normalize(vWNrm0) : -normalize(vWNrm0);
  if (vWPos.y > uTop) discard;
  for (int i = 0; i < 16; i++) { if (uCutB[i].x > 0.0 && vWPos.y < uCutB[i].y) { vec2 pa = vWPos.xz - uCutA[i].xy, ba = uCutA[i].zw - uCutA[i].xy; float L = length(ba); float al = dot(pa, ba) / L; float pp = abs(pa.x * ba.y - pa.y * ba.x) / L; if (al > -0.6 && al < L + 0.6 && pp < uCutB[i].x) discard; } } // 직사각형 컷
  if (uTop < 1e4) { for (int i = 0; i < 10; i++) { if (uLM[i].z > 0.0 && distance(vWPos.xz, uLM[i].xy) < uLM[i].z * .9 && vWPos.y > 3.0) discard; } }
  {
  float wall = 1.0 - smoothstep(.45,.7,abs(vWNrm.y)); fWall = wall;
  vec2 nn = normalize(vWNrm.xz + vec2(1e-5));
  vec2 tn = vec2(nn.y, -nn.x); fTan = tn;
  float u = dot(vWPos.xz, tn);
  float y = vWPos.y;
  float hb = h11(vBid + 1.0);
  float hr = h11(vBid + 2.0);
  int st;
  if (vBH > 42.0) st = ST_HI[int(floor(hr * 3.999))];
  else if (vBH > 16.0) st = ST_MID[int(floor(hr * 5.999))];
  else if (vBH > 0.5) st = ST_LO[int(floor(hr * 4.999))];
  else st = int(floor(hr * 7.999));
  vec2 msz = SW[st];
  const float GF = 4.5;
  vec4 tc; vec3 tnm;
  if (false) { // 1층 가짜 상점(임의 쇼윈도·실내) 텍스처 제거 — 위층 외벽을 그대로 내림
    vec2 mc = vec2(u / 6.0, y / 4.5);
    float sr = h11(floor(mc.x) * 1.7 + vBid * 1.3); int k6 = int(floor(sr * 5.999)); float s = float(k6 < 3 ? k6 : k6 + 1);
    vec2 so = vec2(mod(s, 4.0) * .25, floor(s / 4.0) * .5);
    vec2 lc = clamp(fract(mc), .003, .997);
    vec2 uv = so + vec2(lc.x, 1.0 - lc.y) * vec2(.25, .5);
    vec2 dx = dFdx(mc) * vec2(.25, -.5), dy = dFdy(mc) * vec2(.25, -.5);
    tc = textureGrad(tShop, uv, dx, dy); tnm = textureGrad(tShopN, uv, dx, dy).xyz;
    fShop = 1.0;
  } else {
    vec2 mc = vec2(u / msz.x, (y - GF) / msz.y);
    vec2 cell = floor(mc);
    float variant = step(.62, h11(cell.x * 3.1 + cell.y * 7.7 + vBid));
    float slot = float(st) * 2.0 + variant;
    vec2 so = vec2(mod(slot, 4.0), floor(slot / 4.0)) * .25;
    vec2 lc = clamp(fract(mc), .003, .997);
    vec2 uv = so + vec2(lc.x, 1.0 - lc.y) * .25;
    vec2 dx = dFdx(mc) * vec2(.25, -.25), dy = dFdy(mc) * vec2(.25, -.25);
    tc = textureGrad(tFac, uv, dx, dy); tnm = textureGrad(tFacN, uv, dx, dy).xyz;
    float rowOn = step(.3, h11(cell.y * 3.7 + vBid * 1.3));
    fLit = step(.55, h11(cell.x * 13.1 + cell.y * 7.3 + vBid)) * rowOn;
  }
  vec3 alb = tc.rgb;
  float msk = tc.a;
  fGlass = smoothstep(.72, .92, msk) * wall;
  fSign = smoothstep(.3, .45, msk) * (1.0 - smoothstep(.65, .75, msk)) * wall;
  // 건물별 색 변주
  vec3 tint = mix(vec3(1.0), vec3(1.06, 1.0, .92), h11(vBid + 5.0)) * (0.9 + 0.2 * hb);
  alb = mix(alb * tint, alb, fGlass);
  // 지붕
  if (wall < .5) { alb = texture2D(tRoof, vWPos.xz / 6.0).rgb * vec3(.95, .94, .92) * (0.85 + .2 * hb); fGlass = 0.0; fSign = 0.0; }
  else fNrmT = tnm * 2.0 - 1.0;
  // 1층 유리 너머 실내: 인테리어 매핑(시점에 따라 바닥·천장·옆벽·안쪽 벽이 입체로 보임)
  if (wall > .5 && y < 4.5 && msk > .78 && msk < .86) {
    vec3 rdW = normalize(vWPos - cameraPosition);
    vec3 rd = vec3(dot(rdW.xz, tn), rdW.y, -dot(rdW.xz, nn));
    if (rd.z > .02) {
      float mx = u / 6.0, cid = floor(mx);
      float kind = floor(h11(cid * 3.7 + vBid * 1.9) * 7.999);
      vec3 ic = roomShade(vec3(fract(mx) * 6.0, clamp(y - .3, 0.0, 3.0), 0.0), rd, vec3(6.0, 3.0, 4.2), kind, 0.0, tSfInt);
      float fr = pow(1.0 - rd.z, 4.0);
      fIntC = ic * (1.0 - fr * .6); alb = ic * .18; fGlass = .12 + fr * .5; fNrmT = vec3(0., 0., 1.);
    }
  }
  // 랜드마크 외관 (건물별 실제 색·재질)
  int lmS = 0; for (int i = 0; i < 12; i++) { if (uLMS[i].z > 0.0 && distance(vWPos.xz, uLMS[i].xy) < uLMS[i].z) lmS = int(uLMS[i].w + .5); }
  if (lmS > 0 && y > 4.3) {
    float up = vWNrm.y; vec2 n2 = normalize(vWNrm.xz + 1e-5);
    float gy = fract(y / 4.0), gx = fract(u / 1.8);
    float grid = step(.05, gx) * step(gx, .95) * step(.07, gy) * step(gy, .93);
    vec3 glassC = mix(vec3(.2, .27, .34), vec3(.46, .56, .64), gy);
    float nz = h11(floor(vWPos.x * 1.5) + floor(vWPos.z * 1.5) * 7.0 + floor(y * 1.5) * 13.0);
    fNrmT = vec3(0., 0., 1.);
    if (lmS == 1) { bool south = n2.y < -.3 || up > .45;
      if (south) { // 스텝 가든: 층마다 콘크리트 테라스 턱 + 덩어리진 수목(부드러운 노이즈)
        float fy = fract(y / 4.2); float ledge = step(fy, .14);
        float leaf = fbm3(vWPos * vec3(.9, 1.3, .9)); float leaf2 = fbm3(vWPos * 3.1 + 7.0);
        vec3 g1 = mix(vec3(.10, .21, .08), vec3(.27, .42, .16), smoothstep(.3, .75, leaf)); g1 = mix(g1, vec3(.36, .47, .2), smoothstep(.62, .9, leaf2) * .5);
        float over = smoothstep(.35, .6, leaf + (fy - .14) * 1.2); // 턱 위로 늘어진 잎
        alb = mix(vec3(.62, .62, .6), g1, max(1.0 - ledge, over)); fGlass = 0.0;
        fNrmT = vec3((leaf2 - .5) * 1.4, (leaf - .5) * 1.4, 1.0) * (1.0 - ledge * (1.0 - over)) + vec3(0., 0., 1.) * ledge * (1.0 - over); }
      else { alb = mix(vec3(.5, .54, .57), glassC, grid); fGlass = grid * wall; } }
    else if (lmS == 2) { float band = mod(floor(y / 5.0 + h11(vBid) * 3.0), 4.0);
      vec3 cc = band < 1.0 ? vec3(.5, .19, .12) : band < 2.0 ? vec3(.17, .16, .33) : band < 3.0 ? vec3(.66, .46, .15) : vec3(.38, .14, .21); cc *= .78 + .18 * fbm3(vWPos * .7);
      float win = step(.72, fract(y / 2.5)) * step(.1, fract(u / 2.2)); alb = mix(cc, glassC * .8, win * .7); fGlass = win * .6 * wall; }
    else if (lmS == 3) { alb = mix(vec3(.52, .57, .62), glassC, grid); fGlass = grid * wall; }
    else if (lmS == 4) { float pnl = step(.08, fract(u / 1.2)) * step(.04, fract(y / 4.0)); alb = mix(vec3(.78, .78, .76), vec3(.95, .95, .93), pnl); fGlass = 0.0; }
    else if (lmS == 5) { float g2 = step(.12, fract(u / 3.0)) * step(.16, fract(y / 3.6)); alb = mix(vec3(.6, .56, .48), vec3(.8, .75, .66), g2); fGlass = (1.0 - g2) * 0.0; }
    else if (lmS == 6) { alb = mix(vec3(.44, .32, .24), vec3(.62, .48, .36), .5 * nz + .5 * step(.2, fract(y / 3.8))); fGlass = 0.0; }
    else if (lmS == 7) { alb = vec3(.13, .13, .14) + vec3(.07) * nz; fGlass = 0.0; }
    else if (lmS == 8) { alb = up > .45 ? vec3(.2, .2, .22) : vec3(.74, .2, .13); fGlass = 0.0; }
    else if (lmS == 9) { float g3 = grid * step(9.0, y); alb = mix(vec3(.56, .33, .25), glassC, g3); fGlass = g3 * wall; }
    if (wall < .5 && lmS != 1 && lmS != 8) alb = vec3(.58, .58, .56);
    fSign = 0.0; fLit = fLit * step(.5, fGlass);
  }
  alb *= mix(.62, 1.0, smoothstep(0.0, 1.6, y));
  diffuseColor.rgb = alb;
  }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(.86, .2, fGlass);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  metalnessFactor = mix(0.0, .22, fGlass) * (1.0 - .6 * uNight);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  if (fWall > .5) {
    vec3 N = normalize(vWNrm), T = normalize(vec3(fTan.x, 0.0, fTan.y)), B = vec3(0.0, 1.0, 0.0);
    vec3 nw = normalize(T * fNrmT.x + B * fNrmT.y + N * max(fNrmT.z, .2));
    normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz);
  }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
  float neon = step(uNeon.x, vWPos.x) * step(vWPos.x, uNeon.y) * step(uNeon.z, vWPos.z) * step(vWPos.z, uNeon.w);
  vec3 warm = mix(vec3(1.0,.62,.3), vec3(1.0,.85,.65), h11(vBid + floor(vWPos.y / 3.5)));
  float shopLit = fShop * step(.15, h11(vBid + floor(dot(vWPos.xz, fTan) / 6.0)));
  float il = dot(diffuseColor.rgb, vec3(.3, .55, .15));
  float inner = .25 + 1.6 * il + .35 * h11(vBid * 1.7 + floor(vWPos.y / 3.5) * 2.3 + floor(dot(vWPos.xz, fTan) / 3.0));
  vec3 glow = warm * fGlass * (fLit * .32 + shopLit * .42) * inner + diffuseColor.rgb * fSign * (1.2 + 1.4 * neon);
  float k = floor(h11(vBid + 19.0) * 4.0);
  vec3 neonC = k < 1.0 ? vec3(1.0,.25,.55) : k < 2.0 ? vec3(.2,.8,1.0) : k < 3.0 ? vec3(1.0,.55,.15) : vec3(.75,.35,1.0);
  float vs = neon * fWall * (1.0 - fShop) * step(fract(dot(vWPos.xz, fTan) / 9.0), .09) * step(vWPos.y, 22.0) * step(.65, h11(vBid * 3.1 + 2.0));
  glow += neonC * vs * 1.6;
  glow += diffuseColor.rgb * shopLit * smoothstep(.08, .3, fGlass) * 1.25; // 1층 가게 실내 조명
  totalEmissiveRadiance += uNight * glow + (1.0 - uNight) * fGlass * fShop * vec3(.05, .05, .045);
  totalEmissiveRadiance += fIntC * mix(.85, 1.25, uNight);
  }`);
    if (CC_LITE) { // 외벽 그림(창문·가게·랜드마크 색) 대신 민무늬 덩어리 색만. 도로 통과 구멍(discard)은 그대로 둠
      const f = sh.fragmentShader, a = f.indexOf('  {\n  float wall = 1.0 - smoothstep(.45,.7,abs(vWNrm.y)); fWall = wall;'), END = '  diffuseColor.rgb = alb;\n  }', b = f.indexOf(END, a);
      if (a > 0 && b > a) sh.fragmentShader = f.slice(0, a) + '  {\n  float wall = 1.0 - smoothstep(.45,.7,abs(vWNrm.y));\n  vec3 alb = mix(vec3(.60,.61,.62), vec3(.74,.74,.73), wall) * (0.95 + 0.08 * h11(vBid + 1.0));\n  alb *= mix(.7, 1.0, smoothstep(0.0, 1.6, vWPos.y));\n  diffuseColor.rgb = alb;\n  }' + f.slice(b + END.length);
      else console.warn('CC_LITE: facade block not found'); }
  };
  m.customProgramCacheKey = () => CC_LITE ? 'facade6lite' : 'facade6';
  return m;
}

// 화면에 붙은 PLATEAU 메시를 건물(batch)별로 지면 y=0에 내려앉힘 (실측 표고차로 떠 보이던 문제)
const _gInv = new THREE.Matrix3(), _gM = new THREE.Matrix4(), _gD = new THREE.Vector3();
function settleTiles(maxN) {
  let n = 0; const t0 = performance.now();
  for (const o of colliders) {
    if (o.userData.gnd) continue;
    let r = o; while (r.parent) r = r.parent;
    if (r !== scene) continue;
    o.userData.gnd = true;
    const g = o.geometry, P = g.attributes.position, B = g.attributes._batchid;
    if (!B) { if (!g.boundsTree) try { g.computeBoundsTree(); } catch (e) {} continue; }
    try {
      o.updateWorldMatrix(true, false);
      const e = o.matrixWorld.elements, top = new Map(), bot = new Map();
      for (let i = 0; i < P.count; i++) { const wy = e[1] * P.getX(i) + e[5] * P.getY(i) + e[9] * P.getZ(i) + e[13]; const b = B.getX(i); if (!(top.get(b) >= wy)) top.set(b, wy); if (!(bot.get(b) <= wy)) bot.set(b, wy); }
      _gInv.setFromMatrix4(_gM.copy(o.matrixWorld).invert());
      const dl = _gD.set(0, 1, 0).applyMatrix3(_gInv);
      const A = g.attributes.aBH;
      for (let i = 0; i < P.count; i++) {
        const b = B.getX(i), bt = bot.get(b);
        if (A) A.setX(i, top.get(b) - bt);
        const sh = -bt; if (Math.abs(sh) > 25 || Math.abs(sh) < .02) continue;
        P.setXYZ(i, P.getX(i) + dl.x * sh, P.getY(i) + dl.y * sh, P.getZ(i) + dl.z * sh);
      }
      P.needsUpdate = true; if (A) A.needsUpdate = true;
      g.computeBoundingBox(); g.computeBoundingSphere();
      if (!LOD1_MESHES.has(o)) try { cutRoadPassages(o); } catch (e) { console.warn('cut', e); } // 씬에 붙은 뒤(최종 행렬)에만 도로 판정 가능
      try { o.geometry.computeBoundsTree(); } catch (e2) {}
    } catch (err) {}
    if (++n >= maxN || performance.now() - t0 > 5) break; // 한 번에 5ms 넘게 붙잡지 않음(이동 중 끊김 방지)
  }
  return n;
}

// ------------------------------------------------------------ PLATEAU tiles
// ------------------------------------------------------------ HERO ASSETS: 핵심 랜드마크는 PLATEAU 건물을 지우고 개별 제작 모델(GLB)로 교체
// HERO_HIDE: 실측 외곽선(로컬 x,z). 이 안에 중심이 있는 PLATEAU 건물(batch)은 삼각형을 제거한다.
const HERO_HIDE = []; // (타일 로드 시점의 행렬이 최종 좌표가 아니어서 외곽선 판정은 쓰지 않고 gml_id로 숨긴다)
// PLATEAU 2024 캐널시티: LOD1 상자 3개(그랜드하얏트 50m / 단지 전체 45m 단일 블록 / 하얏트 저층부 24m) → 개별 모델로 교체
const HERO_GML = [/* 天神ビジネスセンター(Ⅰ) → buildTBC1 */ 'bldg_ec90d85c', /* FDGC テラス·연결동·大名小学校 南校舎 → buildDaimyoGC */ 'bldg_ab641dae', 'bldg_02a798d1', 'bldg_13653bee', /* 天神ツインビル·イムズ(철거)·天神愛眼ビル → buildTenjinTwin·buildTenjinTaiju·buildTenjinAigan */ 'bldg_aadc255e', 'bldg_a407296e', 'bldg_8de67fc6', /* 大丸 本館·エルガーラ·パサージュ 지붕·パークサイド → buildTenjinDaimaru */ 'bldg_3eb58240', 'bldg_d4f099a9', 'bldg_1983d50a', 'bldg_4b0cf461', 'bldg_eab5e244', 'bldg_6b94e980', /* レソラ天神(LV)·岩田屋 本館 → buildTenjinWest */ 'bldg_63f916cc', 'bldg_c2d37565', /* 福岡市役所 본청사·서쪽 저층부·광장 시설물 → buildFukuokaCityHall */ 'bldg_b82af9aa', 'bldg_54b08612', 'bldg_1373bb9a', 'bldg_1ba79e7d', 'bldg_5690eac7', 'bldg_ed6dbe3c', 'bldg_6aa6280c', /* 캐널시티 맞은편 立体駐車場 → buildCanalNorth */ 'bldg_7a508d11', /* 솔라리아 터미널(三越)·솔라리아 플라자·파르코 신관 → buildTenjinSouth */ 'bldg_dc92cceb', 'bldg_be6f750e', 'bldg_3c27983c', 'bldg_c288ad97', 'bldg_1efeaa1a', 'bldg_59cefc1e', /* 祇園町西 보도교를 땅까지 채운 PLATEAU 상자 → buildGionBridge */ 'bldg_ecd93320', /* 캐널시티 비즈니스센터↔이스트빌 연결통로(PLATEAU 덩어리) → buildCanalEast 유리 통로 */ 'bldg_4c0be8af', /* ミーナ天神 → buildMina */ 'bldg_b9120b17', /* 福岡大名ガーデンシティ → buildDaimyoGC */ 'bldg_8d08ab26', 'bldg_5c215595', /* キャナルシティ博多イーストビル → buildCanalEast */ 'bldg_777f682f', /* 天神中央公園 소형 건물·ハレノガーデン → buildTenjinPark */ 'bldg_71d4ffc3', 'bldg_214a22d5', 'bldg_82d1a01b', 'bldg_60b81c91', 'bldg_de7b2564', 'bldg_c974b895', 'bldg_fb84a788', 'bldg_56479364', 'bldg_3ffec1ab', /* 住吉神社 → buildSumiyoshi */ 'bldg_1c44f493', 'bldg_cd844bb2', 'bldg_3c6d0806', 'bldg_df1855cf', 'bldg_ec4b5e0f', /* 警固公園·警固神社·社務所ビル → buildKego */ 'bldg_e7c4a782', 'bldg_aff83f11', 'bldg_018f2eb5', 'bldg_193d87b4', 'bldg_9e3e6a1c', 'bldg_b7b65827', 'bldg_8d8e9bf7', 'bldg_918b8653', 'bldg_9371cb64', 'bldg_9945b006', 'bldg_f5f2c76b', 'bldg_d320b0d2', /* 岩田屋 본관↔신관 연결부를 땅~29m 상자로 만든 PLATEAU → buildTenjinCore 유리 다리 2개 */ 'bldg_e8206dbe', /* 博多千年門 PLATEAU 상자 */ 'bldg_67687991', /* 赤煉瓦文化館·貴賓館 → 사진 기반 모델 */ 'bldg_f375a460', 'bldg_febd87d6', /* 天神ビジネスセンターⅡ 부지의 철거 전 건물(PLATEAU 2024) */ 'bldg_631b6a44', 'bldg_0ddea8de', 'bldg_093c8897', 'bldg_78c78694', 'bldg_c443c592', /* 天神住友生命FJ 부지의 철거 전 건물 */ 'bldg_4d214a31', 'bldg_1931c3d7', 'bldg_05727762', 'bldg_b185a00e', 'bldg_77dcd46b', /* 西日本シティビル 부지의 공사 가설물(PLATEAU 2024) */ 'bldg_b3f0e5c5', 'bldg_c858ff86', 'bldg_7aaf5144', 'bldg_f492e363', 'bldg_68d032ca', 'bldg_385dbc1c', 'bldg_3f6ee7c1', 'bldg_0f41bd4a', 'bldg_0c6dbf3a', 'bldg_19ff4d7a', 'bldg_576bfdfb', 'bldg_71eb20b5', 'bldg_f4a1152c', 'bldg_974cbd63', 'bldg_ac6f92d2', 'bldg_756c846d', 'bldg_d1b88553', 'bldg_ca23b431', 'bldg_c74fec64', /* 博多口 광장 시설물 → buildHakataPlaza */ 'bldg_6ea15d36', 'bldg_facadebf', 'bldg_5489a826', /* 아크로스 LOD2 */ 'bldg_02d292a5',
  /* ONE FUKUOKA 부지(구 건물) */ 'bldg_d0925b64', 'bldg_8416ac75', /* 다이마루·엘가라·파사주 */ 'bldg_3eb58240', 'bldg_1983d50a', 'bldg_d4f099a9', 'bldg_4b0cf461',
  /* 이와타야 본관·신관 */ 'bldg_c2d37565', 'bldg_b7db7a16', /* 후쿠오카 파르코 */ 'bldg_563b61f0', 'bldg_bdf0d9e4', 'bldg_825518a9',
  /* JR博多シティ 본체(56.2m) */ 'bldg_46d02246', /* 博多口 대지붕을 상자로 표현한 것(22.8m) */ 'bldg_b0d92def',
  /* KITTE博多(博多マルイ) 61m · JRJP博多ビル 59.7m */ 'bldg_96db5ba4', 'bldg_7862419d',
  /* 博多口 광장 앞 건물들 (실측 창호 모델로 교체): 福岡朝日ビル·福岡センタービル·博多新三井ビル·ルートイン·博多バスターミナル */ 'bldg_64c28f1e', 'bldg_7515afd3', 'bldg_f8ecbf5e', 'bldg_d46fc4ff', 'bldg_7b532f7a', /* 櫛田神社 경내(OSM 외곽선 way 45779975 안)·직접 모델과 겹치는 PLATEAU 건물 */ 'bldg_fd607e0a', 'bldg_1ea8642c', 'bldg_657ea0d1', 'bldg_a11d8658', 'bldg_c06bd7ba', 'bldg_d40c527c', 'bldg_f29c01f3', 'bldg_63aa72c0', 'bldg_3ddfb249', 'bldg_42a94410', 'bldg_308b61df', 'bldg_78effe3f', 'bldg_7c6f8fb7', 'bldg_47fd6925', 'bldg_4e001929', 'bldg_edee91cb', 'bldg_ebecc3da', 'bldg_3e23dd68', 'bldg_f791690a', 'bldg_ce71db79', 'bldg_8cbf5f3a', 'bldg_1ccc2b2a', 'bldg_6114a08a', 'bldg_efe11d44', 'bldg_fb596366', 'bldg_f89455ca', 'bldg_6dbb6513', 'bldg_13525a81', 'bldg_d17f3fe1', 'bldg_6e6c1e16', 'bldg_cce92885', 'bldg_4fb8f2c8', 'bldg_aae24a58'];
function inPolyXZ(x, z, poly) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; }
function heroHideBatches(o, dupSet) {
  const g = o.geometry, P = g.attributes.position, B = g.attributes._batchid; if (!B || (!HERO_HIDE.length && !HERO_GML.length && !dupSet)) return;
  const e = o.matrixWorld.elements, acc = new Map();
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); const b = B.getX(i); const a = acc.get(b) || [0, 0, 0]; a[0] += e[0] * x + e[4] * y + e[8] * z + e[12]; a[1] += e[2] * x + e[6] * y + e[10] * z + e[14]; a[2]++; acc.set(b, a); }
  let bt = null; for (let p = o; p && !bt; p = p.parent) bt = p.batchTable;
  let gml = null; try { gml = bt && bt.getPropertyArray('gml_id'); } catch (e) {}
  const hide = new Set(); for (const [b, a] of acc) { const cx = a[0] / a[2], cz = a[1] / a[2]; if (HERO_HIDE.some(h => inPolyXZ(cx, cz, h.poly)) || (gml && gml[b] && (HERO_GML.some(g => gml[b].startsWith(g)) || (dupSet && dupSet.has(gml[b]))))) hide.add(b); }
  if (!hide.size) return;
  const idx = g.index ? g.index.array : null, n = idx ? idx.length : P.count, out = [];
  for (let t = 0; t < n; t += 3) { const a = idx ? idx[t] : t; if (hide.has(B.getX(a))) continue; out.push(a, idx ? idx[t + 1] : t + 1, idx ? idx[t + 2] : t + 2); }
  g.setIndex(out); g.computeBoundingSphere(); g.computeBoundingBox();
}
const TILESETS = [
  'https://assets.cms.plateau.reearth.io/assets/bf/d8ff81-ad03-486b-a021-6865e50c3b23/40130_fukuoka-shi_city_2024_citygml_2_op_bldg_3dtiles_40133_chuo-ku_lod2/tileset.json',
  'https://assets.cms.plateau.reearth.io/assets/15/c3e22e-aa0a-411c-b34d-d40035ae940b/40130_fukuoka-shi_city_2024_citygml_2_op_bldg_3dtiles_40132_hakata-ku_lod2/tileset.json',
];
const LOD2_IDS = new Set(), LOD1_MESHES = new Set();
const gmlOf = o => { let bt = null; for (let p = o; p && !bt; p = p.parent) bt = p.batchTable; try { return bt && bt.getPropertyArray('gml_id'); } catch (e) { return null; } };
const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.181.0/examples/jsm/libs/draco/gltf/');
const tilesets = [];
const colliders = [];
const groundSamples = [];
let groundY = 0, groundLocked = true; // PLATEAU 건물 하단 실측: 원점 타원체고 34m에서 지면 ≈ 0

for (const url of TILESETS) {
  const t = new TilesRenderer(url);
  t.registerPlugin(new ReorientationPlugin({ lat: ORIGIN.lat * D2R, lon: ORIGIN.lon * D2R, height: ORIGIN.h, recenter: true }));
  t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
  t.errorTarget = 12;
  t.lruCache.minSize = 1200; t.lruCache.maxSize = 2400;
  t.setCamera(camera);
  t.setResolutionFromRenderer(camera, renderer);
  const isLod1 = /_lod1\//.test(url);
  t.addEventListener('load-model', ({ scene: s }) => {
    let newIds = false;
    s.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      if (o.material && o.material.dispose) o.material.dispose();
      try { // 건물(batch)별 높이 → 높이에 맞는 외벽 스타일
        o.updateWorldMatrix(true, false);
        if (!isLod1) { const gm = gmlOf(o), B0 = o.geometry.attributes._batchid; if (gm && B0) { for (let i = 0; i < B0.count; i += 3) { const id = gm[B0.getX(i)]; if (id && !LOD2_IDS.has(id)) { LOD2_IDS.add(id); newIds = true; } } } }
        else LOD1_MESHES.add(o);
        heroHideBatches(o, isLod1 ? LOD2_IDS : null);
        const g = o.geometry, P = g.attributes.position, B = g.attributes._batchid;
        if (B && !g.attributes.aBH) {
          const e = o.matrixWorld.elements, top = new Map(), bot = new Map();
          for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); const wy = e[1] * x + e[5] * y + e[9] * z + e[13]; const b = B.getX(i); if (!(top.get(b) >= wy)) top.set(b, wy); if (!(bot.get(b) <= wy)) bot.set(b, wy); }
          const a = new Float32Array(P.count); for (let i = 0; i < P.count; i++) { const b = B.getX(i); a[i] = top.get(b) - bot.get(b); }
          g.setAttribute('aBH', new THREE.BufferAttribute(a, 1));
        }
      } catch (e) {}
      o.material = makeFacadeMaterial();
      colliders.push(o); // 충돌용 BVH는 settleTiles에서 지면 보정 직후 한 번만 만든다(같은 메시에 두 번 만들던 것 제거)
    });
    if (newIds) for (const m of LOD1_MESHES) { try { heroHideBatches(m, LOD2_IDS); m.geometry.computeBoundsTree(); } catch (e) {} } // 늦게 들어온 LOD2와 겹치는 LOD1 숨김
  });
  t.addEventListener('dispose-model', ({ scene: s }) => {
    s.traverse(o => { if (o.isMesh) { if (o.userData.cutMesh) { scene.remove(o.userData.cutMesh); o.userData.cutMesh.geometry.dispose(); } LOD1_MESHES.delete(o); const i = colliders.indexOf(o); if (i >= 0) colliders.splice(i, 1); try { o.geometry.disposeBoundsTree(); } catch (e) {} } });
  });
  // 타일(또는 구 전체 tileset.json) 내려받기가 한 번 실패하면 TilesRenderer는 다시 시도하지 않는다 → 博多区 파일 하나가 실패하면 中洲·博多 건물이 통째로 빠짐. 실패분을 주기적으로 되살려 다시 받게 함(최대 40회, 간격 점점 늘림)
  t.addEventListener('load-tileset', ({ tileset }) => { const w = x => { for (const c of (x.children || [])) { if (x.geometricError > 0 && c.geometricError >= x.geometricError) c.geometricError = x.geometricError * .999; w(c); } }; try { if (tileset && tileset.root) w(tileset.root); } catch (e) {} });
  t.addEventListener('load-error', ({ url, error }) => console.warn('tile load-error', url, error && error.message));
  { let tries = 0; const retry = () => { const failed = (t.stats && t.stats.failed) || 0, rootFail = t.rootLoadingState === -1; if ((failed > 0 || rootFail) && tries < 40) { tries++; try { t.resetFailedTiles(); } catch (e) {} console.warn('tiles retry', tries, url.split('/').slice(-2, -1)[0], failed); } setTimeout(retry, Math.min(30000, 3000 + tries * 1500)); }; setTimeout(retry, 3000); }
  scene.add(t.group);
  tilesets.push(t);
}
function calibrateGround() {
  if (groundLocked) return;
  groundSamples.length = 0;
  const _b = new THREE.Box3();
  for (const t of tilesets) t.group.traverse(o => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    if (Math.abs(_b.min.y) < 500) groundSamples.push(_b.min.y);
  });
  if (groundSamples.length < 40) return;
  const a = groundSamples.slice().sort((x, y) => x - y);
  groundY = a[Math.floor(a.length * 0.25)];
  groundLocked = true;
  groundGroup.position.y = groundY - 0.08;
}

// ------------------------------------------------------------ WORLD: 실제 도로(OSM)·횡단보도·신호등·가로등·전봇대·가로수·강
const cityGroup = new THREE.Group(); scene.add(cityGroup);
const signGroup = new THREE.Group(); scene.add(signGroup);
const world = { ready: false, props: [], signals: [], lampsMat: null, wetU: { value: 0 }, chunks: [], sigRef: new Map() };
const timeU = { value: 0 };
const L_ROAD_Y = c => .05 + (8 - c) * .006;
// --- 공통 재질
const paverMat = new THREE.MeshStandardMaterial({ map: TEX.paver, color: 0xa8a59f, roughness: .9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const grassMat = new THREE.MeshStandardMaterial({ map: TEX.grass, color: 0xffffff, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
const pitchMat = new THREE.MeshStandardMaterial({ color: 0x9b7d62, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -1.5 });
const curbMat = new THREE.MeshStandardMaterial({ color: 0xbdbab3, roughness: .85, side: THREE.DoubleSide });
const concMat = new THREE.MeshStandardMaterial({ map: TEX.concrete, color: 0xb9b6b0, roughness: .95, side: THREE.DoubleSide });
const greyMetal = new THREE.MeshStandardMaterial({ color: 0x8f949a, roughness: .45, metalness: .6 });
const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3b3f44, roughness: .5, metalness: .5 });
const poleConc = new THREE.MeshStandardMaterial({ color: 0xa9a7a1, roughness: .9 });
const wireMat = new THREE.LineBasicMaterial({ color: 0x1d1f22, transparent: true, opacity: .85 });
function uvXZ(pos, s) { const uv = []; for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / s, pos[i + 2] / s); return uv; }
function meshFromTris(pos, mat, s, y = 0) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (s) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvXZ(pos, s), 2));
  const n = new Float32Array(pos.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  const m = new THREE.Mesh(g, mat); m.position.y = y; m.receiveShadow = true; return m;
}
function triPoly(rings) { // rings: [[x,z],...] 첫번째=외곽
  const contour = rings[0].map(p => new THREE.Vector2(p[0], p[1])), holes = rings.slice(1).map(r => r.map(p => new THREE.Vector2(p[0], p[1])));
  if (contour.length < 3) return [];
  let tris; try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { return []; }
  const all = contour.concat(...holes), out = [];
  for (const t of tris) {
    const a = all[t[0]], b = all[t[1]], c = all[t[2]];
    const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (cr > 0) out.push(a.x, 0, a.y, c.x, 0, c.y, b.x, 0, b.y); else out.push(a.x, 0, a.y, b.x, 0, b.y, c.x, 0, c.y);
  }
  return out;
}
// --- 도로 셰이더 (차선·중앙선·정지선·가로등 불빛)
const roadMat2 = new THREE.MeshStandardMaterial({ map: TEX.asphalt, color: 0xffffff, roughness: .92, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
roadMat2.onBeforeCompile = sh => {
  sh.uniforms.uNight = facadeUniforms.uNight; sh.uniforms.uWet = world.wetU;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aR; attribute vec4 aS; varying vec4 vR; varying vec4 vS; varying vec3 vRW2;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = aR; vS = aS; vRW2 = (modelMatrix*vec4(position,1.)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform float uNight; uniform float uWet; varying vec4 vR; varying vec4 vS; varying vec3 vRW2;
float lineM(float x, float c, float w){ float fw = fwidth(x) + .002; return 1.0 - smoothstep(w*.5 - fw, w*.5 + fw, abs(x - c)); }
float dashM(float v, float on, float per){ float f = mod(v, per); float fw = fwidth(v) + .01; return smoothstep(0., fw, f) * (1.0 - smoothstep(on - fw, on, f)); }
float rh2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float paint = 0.0;`)
    .replace('#include <map_fragment>', `
  vec4 sampledDiffuseColor = texture2D(map, vRW2.xz / 4.0);
  vec3 asp = sampledDiffuseColor.rgb;
  float u = vR.x, v = vR.y, hw = vR.z, dJ = vR.w, stop = vS.x, L = vS.y, ow = vS.z, cls = vS.w;
  float ad = abs(dJ), cut = abs(stop);
  float open = step(cut, ad);
  float twoWay = 1.0 - step(.5, abs(ow));
  vec3 col = vec3(.9, .9, .87); float m = 0.0; float yel = 0.0;
  // 바퀴 자국 (약간 어둡게)
  float lw0 = twoWay > .5 ? max(hw - .4, 1.0) / max(floor(L / 2.0), 1.0) : (2.0 * hw - .8) / max(L, 1.0);
  float lane = twoWay > .5 ? fract(abs(u) / lw0) : fract((u + hw - .4) / lw0);
  asp *= 1.0 - .07 * (1.0 - smoothstep(.0, .12, abs(lane - .28))) - .07 * (1.0 - smoothstep(.0, .12, abs(lane - .72)));
  if (hw > 2.4) m = max(m, lineM(abs(u), hw - .35, .15) * open);
  if (twoWay > .5 && L >= 2.0) {
    if (cls < 3.5) { float c2 = max(lineM(u, .12, .15), lineM(u, -.12, .15)); m = max(m, c2 * open); yel = max(yel, c2 * open); }
    else if (cls < 4.5) m = max(m, lineM(u, 0.0, .15) * open);
    else m = max(m, lineM(u, 0.0, .15) * dashM(v, 5.0, 10.0) * open);
  }
  float nside = twoWay > .5 ? floor(L / 2.0) : L;
  for (int k = 1; k < 4; k++) {
    if (float(k) >= nside) break;
    if (twoWay > .5) { float pu = float(k) * (hw - .4) / nside; m = max(m, max(lineM(u, pu, .15), lineM(u, -pu, .15)) * dashM(v, 5.0, 10.0) * open); }
    else { float pu = -hw + .4 + float(k) * (2.0 * hw - .8) / L; m = max(m, lineM(u, pu, .15) * dashM(v, 5.0, 10.0) * open); }
  }
  if (stop > 0.0 && ad > cut && ad < cut + .45) {
    float side = twoWay > .5 ? step(0.0, u * sign(dJ)) : step(0.0, ow * sign(dJ));
    m = max(m, side * step(abs(u), hw - .3));
  }
  m *= .82 + .18 * rh2(floor(vRW2.xz * 6.0));
  paint = m;
  vec3 pc = mix(col, vec3(.95, .72, .18), yel);
  diffuseColor.rgb *= mix(asp, pc, m);`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(mix(.93, .78, paint), .22, uWet);`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  if (cls < 4.5) { float vv = mod(v - 10.0, 30.0); float da = min(vv, 30.0 - vv); float dd = length(vec2(da, abs(u) - (hw - 1.0)));
    totalEmissiveRadiance += uNight * vec3(1., .78, .5) * (1.0 - smoothstep(1.0, 10.0, dd)) * .05; }
  totalEmissiveRadiance += uNight * vec3(.02, .022, .03) * paint;`);
};
roadMat2.customProgramCacheKey = () => 'road2';
// 횡단보도
const crossMat = new THREE.MeshStandardMaterial({ color: 0xe9e8e3, roughness: .8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
crossMat.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aC; varying vec2 vC; varying vec3 vCW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvC = aC; vCW = (modelMatrix*vec4(position,1.)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vC; varying vec3 vCW; float rh3(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }')
    .replace('#include <color_fragment>', `#include <color_fragment>
  float f = fract(vC.x / .9); float fw = fwidth(vC.x / .9) * 1.5;
  float s = smoothstep(.0, fw, f) * (1.0 - smoothstep(.5 - fw, .5, f));
  float wear = .75 + .25 * rh3(floor(vCW.xz * 5.0));
  diffuseColor.a = s * wear * (1.0 - smoothstep(1.85, 2.0, abs(vC.y)));`);
};
// 물
const waterMat = new THREE.MeshStandardMaterial({ color: 0x1f3b3f, roughness: .06, metalness: .15 });
waterMat.onBeforeCompile = sh => {
  sh.uniforms.uTime = timeU; sh.uniforms.uNight = facadeUniforms.uNight;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWW = (modelMatrix*vec4(position,1.)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uNight; varying vec3 vWW; vec2 gW = vec2(0.0);')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec2 p = vWW.xz; float t = uTime;
    vec2 g = vec2(0.0);
    g += vec2(.8, .6) * cos(dot(p, vec2(.8, .6)) * .9 + t * 1.3) * .5;
    g += vec2(-.5, .9) * cos(dot(p, vec2(-.5, .9)) * 1.7 + t * 1.9) * .3;
    g += vec2(.95, -.3) * cos(dot(p, vec2(.95, -.3)) * 3.1 + t * 2.7) * .18;
    g += vec2(.2, 1.0) * cos(dot(p, vec2(.2, 1.)) * 6.3 + t * 3.6) * .09;
    g += vec2(-.83, -.55) * cos(dot(p, vec2(-.83, -.55)) * 2.3 + t * 1.6 + sin(p.x * .05) * 3.0) * .25;
    g += vec2(.6, -.8) * cos(dot(p, vec2(.6, -.8)) * 4.7 + t * 3.1 + sin(p.y * .07) * 4.0) * .14;
    g += vec2(-.1, .99) * cos(dot(p, vec2(-.1, .99)) * 11.0 + t * 5.0) * .05;
    gW = g; vec3 nw = normalize(vec3(-g.x * .16, 1.0, -g.y * .16));
    normal = normalize((viewMatrix * vec4(nw, 0.0)).xyz); }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { // 밤 수면에 비친 불빛: 보는 사람 쪽으로 길게 뻗는 반사(비스듬히 볼 때만 보이고, 위에서 내려다보면 사라짐). 노을 시간대에는 없음
    vec3 vd = normalize(vWW - cameraPosition); vec2 dv = vWW.xz - cameraPosition.xz; float dist = length(dv);
    float graze = pow(1.0 - clamp(-vd.y, 0.0, 1.0), 6.0);
    float a = atan(dv.y, dv.x) * 70.0; float ci = floor(a); float f = fract(a);
    float n1 = fract(ci * .1031); n1 *= n1 + 33.33; n1 *= n1 + n1; n1 = fract(n1);
    float n2 = fract(n1 * 17.13); float n3 = fract(n1 * 91.7);
    vec3 lc = n2 < .74 ? vec3(1.0, .74, .46) : n2 < .88 ? vec3(.92, .95, 1.0) : vec3(1.0, .42, .5);
    float r0 = 30.0 + n3 * 260.0;
    float band = smoothstep(r0, r0 + 12.0, dist) * (1.0 - smoothstep(r0 + 70.0, r0 + 160.0, dist));
    float streak = step(.7, n1) * (1.0 - smoothstep(.1, .46, abs(f - .5))) * band * (.5 + .5 * cos(gW.x * 9.0 + gW.y * 7.0 + uTime * 2.0));
    totalEmissiveRadiance += smoothstep(.5, 1.0, uNight) * lc * streak * graze * .5 + uNight * vec3(.012, .02, .03); }`);
};
// 수면 구멍용 스텐실 마스크
const stencilMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });

// --- 인스턴스 헬퍼 (300m 격자 단위로 나눠 프러스텀 컬링)
function scatter(geom, mat, list, opts = {}) { // list: [{x,z,ry,s,sy,c}]
  const cells = new Map();
  const CSZ = opts.cell || 300;
  for (const it of list) { const k = Math.floor(it.x / CSZ) + ',' + Math.floor(it.z / CSZ); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(it); }
  const out = [];
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), E = new THREE.Euler(), C = new THREE.Color();
  for (const arr of cells.values()) {
    const im = new THREE.InstancedMesh(geom, mat, arr.length);
    arr.forEach((it, i) => { E.set(0, it.ry || 0, 0); Q.setFromEuler(E); S.set(it.s || 1, it.sy || it.s || 1, it.s || 1); P.set(it.x, it.y || 0, it.z); M.compose(P, Q, S); im.setMatrixAt(i, M); if (it.c !== undefined) im.setColorAt(i, C.set(it.c)); });
    im.castShadow = !!opts.shadow; im.receiveShadow = false;
    im.computeBoundingSphere(); (opts.group || cityGroup).add(im); out.push(im);
    im.userData.cull = opts.cull || 650; im.userData.cullMin = opts.cullMin || 0; im.userData.kind = opts.kind || ''; world.chunks.push(im);
    if (opts.keep) im.userData.items = arr;
  }
  return out;
}
function mergeGeoms(list) { // [[geom, matrix]] → 하나 (position/normal만)
  const pos = [], nrm = [];
  const v = new THREE.Vector3(), n = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const [g0, mtx] of list) {
    const g = g0.index ? g0.toNonIndexed() : g0; nm.getNormalMatrix(mtx);
    const P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(mtx); n.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); pos.push(v.x, v.y, v.z); nrm.push(n.x, n.y, n.z); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); return g;
}
const MT = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));
// 모델 (로컬 +Z = 도로 쪽)
const MODELS = {};
function buildModels() {
  // 가로등: 기둥 + 도로 쪽 팔 + 등기구
  MODELS.lampPole = mergeGeoms([[new THREE.CylinderGeometry(.07, .11, 8, 8), MT(0, 4, 0)], [new THREE.BoxGeometry(.08, .08, 1.9), MT(0, 7.85, .9)], [new THREE.CylinderGeometry(.09, .09, .5, 8), MT(0, .25, 0)]]);
  MODELS.lampHead = mergeGeoms([[new THREE.BoxGeometry(.36, .12, .7), MT(0, 7.78, 1.85)]]);
  // 전봇대: 콘크리트 기둥 + 완금 2개 + (변압기)
  MODELS.pole = mergeGeoms([[new THREE.CylinderGeometry(.13, .19, 12, 10), MT(0, 6, 0)]]);
  MODELS.arms = mergeGeoms([[new THREE.BoxGeometry(1.8, .1, .1), MT(0, 11.2, 0)], [new THREE.BoxGeometry(1.4, .09, .09), MT(0, 10.3, 0)], [new THREE.BoxGeometry(.5, .5, .06), MT(0, 2.6, .16)]]);
  MODELS.poleLamp = mergeGeoms([[new THREE.BoxGeometry(1.0, .05, .05), MT(-.5, 6.9, 0)], [new THREE.BoxGeometry(.5, .1, .2), MT(-1.0, 6.82, 0)]]);
  MODELS.trans = mergeGeoms([[new THREE.CylinderGeometry(.3, .3, .95, 12), MT(.42, 8.6, 0)], [new THREE.CylinderGeometry(.26, .26, .8, 12), MT(-.42, 8.5, 0)]]);
  // 가로수: 줄기 + 덩어리 수관
  MODELS.trunk = mergeGeoms([[new THREE.CylinderGeometry(.11, .17, 3.4, 7), MT(0, 1.7, 0)], [new THREE.CylinderGeometry(.06, .08, 1.6, 5), MT(.35, 3.6, 0, 0, 0, -.6)], [new THREE.CylinderGeometry(.06, .08, 1.5, 5), MT(-.3, 3.5, .1, 0, 0, .6)]]);
  const blobs = []; const R = rng(5);
  const hsh = (x, y, z) => { const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return v - Math.floor(v); };
  for (let i = 0; i < 6; i++) {
    const ico = new THREE.IcosahedronGeometry(1, 1); const p = ico.attributes.position; const nr = new Float32Array(p.count * 3);
    const rad = 1.15 + R() * .55, sq = .78 + R() * .15, seed = R() * 10;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = .9 + .22 * hsh(Math.round(x * 6) + seed, Math.round(y * 6), Math.round(z * 6)) + .08 * Math.sin(x * 9 + seed) * Math.sin(z * 9);
      p.setXYZ(k, x * rad * n, y * rad * n * sq, z * rad * n);
      const l = Math.hypot(x, y, z); nr[k * 3] = x / l; nr[k * 3 + 1] = y / l; nr[k * 3 + 2] = z / l;
    }
    ico.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    const a = i / 5 * 6.28, rr = i ? 1.2 + R() * .4 : 0;
    blobs.push([ico, MT(Math.cos(a) * rr, 4.7 + R() * 1.5 + (i ? 0 : 1.1), Math.sin(a) * rr)]);
  }
  MODELS.crown = mergeGeoms(blobs);
  { const p = MODELS.crown.attributes.position, col = new Float32Array(p.count * 3); for (let k = 0; k < p.count; k++) { const t = THREE.MathUtils.clamp((p.getY(k) - 3.4) / 4, 0, 1); const v = .55 + .45 * t + (hsh(p.getX(k) * 3, p.getY(k) * 3, p.getZ(k) * 3) - .5) * .12; col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = v; } MODELS.crown.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  // 신호등 (일본식 가로형 3구): 기둥 + 도로 위로 뻗은 팔 + 함체 / 램프 3개는 별도
  MODELS.sigPole = mergeGeoms([[new THREE.CylinderGeometry(.11, .14, 6, 10), MT(0, 3, 0)], [new THREE.CylinderGeometry(.06, .07, 4.2, 8), MT(0, 5.6, 2.1, Math.PI / 2, 0, 0)], [new THREE.BoxGeometry(.28, .62, .22), MT(.2, 2.6, 0)]]);
  MODELS.sigHead = mergeGeoms([[new THREE.BoxGeometry(.22, .42, 1.25), MT(0, 5.6, 3.6)], [new THREE.BoxGeometry(.03, .56, 1.45), MT(.13, 5.6, 3.6)], [new THREE.BoxGeometry(.18, .04, .3), MT(-.18, 5.83, 3.2)], [new THREE.BoxGeometry(.18, .04, .3), MT(-.18, 5.83, 3.6)], [new THREE.BoxGeometry(.18, .04, .3), MT(-.18, 5.83, 4.0)]]);
  const lamp = new THREE.CircleGeometry(.15, 16).rotateY(-Math.PI / 2);
  MODELS.sigLamp = [-.4, 0, .4].map(dz => mergeGeoms([[lamp, MT(-.115, 5.6, 3.6 + dz)]])); // 청·황·적 (진입 차량 쪽 -X 를 향함)
  MODELS.pedLamp = mergeGeoms([[new THREE.PlaneGeometry(.2, .2).rotateY(-Math.PI / 2), MT(.345, 2.75, 0)]]);
  MODELS.fencePost = mergeGeoms([[new THREE.CylinderGeometry(.03, .03, .8, 6), MT(0, .4, 0)]]);
}
// --- 마스크 조회 (2.5m 격자: 1=물, 2=도로/보도, 4=건물)
let LM = null; // {data,w,h,e0,n0,mpp}
// 차도 가장자리까지의 거리(m): 음수면 차도 안. n = 차도 밖으로 향하는 방향
function cwD(x, z) { const a = CWY.grid.get(Math.floor(x / 20) + ',' + Math.floor(z / 20)); let best = 1e9, nx = 0, nz = 0; if (a) for (const s of a) { const dx = s[2] - s[0], dz = s[3] - s[1], L2 = dx * dx + dz * dz || 1; const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / L2)); const px = x - s[0] - dx * t, pz = z - s[1] - dz * t, dd = Math.hypot(px, pz), d = dd - s[4]; if (d < best) { best = d; if (dd > 1e-3) { nx = px / dd; nz = pz / dd; } else { const l = Math.sqrt(L2); nx = -dz / l; nz = dx / l; } } } return { d: best, nx, nz }; }
// (x,z)를 차도 가장자리에서 m 이상 떨어지도록 바깥으로 밀어냄. 3m 넘게 밀어야 하면(교차로 한가운데 등) null
function cwClear(x, z, m) { let px = x, pz = z; for (let k = 0; k < 4; k++) { const c = cwD(px, pz); if (c.d >= m) return Math.hypot(px - x, pz - z) <= 3 ? [px, pz] : null; px += c.nx * (m - c.d + .02); pz += c.nz * (m - c.d + .02); } return null; }
function lmAt(x, z) { if (!LM) return 0; const [e, n] = en(new THREE.Vector3(x, 0, z)); const px = Math.floor((e - LM.e0) / LM.mpp), py = Math.floor((LM.n0 - n) / LM.mpp); if (px < 0 || py < 0 || px >= LM.w || py >= LM.h) return 0; return LM.data[py * LM.w + px]; }
// --- 충돌용 원형 장애물 (격자 해시)
const propGrid = new Map();
function addCollider(x, z, r) { const k = Math.floor(x / 10) + ',' + Math.floor(z / 10); if (!propGrid.has(k)) propGrid.set(k, []); propGrid.get(k).push([x, z, r]); }
function propHit(x, z, r) {
  const cx = Math.floor(x / 10), cz = Math.floor(z / 10);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = propGrid.get((cx + i) + ',' + (cz + j)); if (!a) continue; for (const p of a) { const dx = x - p[0], dz = z - p[1]; if (dx * dx + dz * dz < (r + p[2]) ** 2) return p; } }
  return null;
}

async function buildWorld(waterRings) {
  buildModels();
  let O; try { O = await (await fetch('data/osm.json')).json(); } catch (e) { console.warn('osm', e); return; }
  const P = O.pts; const X = i => P[i * 2], Z = i => P[i * 2 + 1];
  const DEF_L = { 1: 4, 2: 4, 3: 2, 4: 2, 5: 1, 6: 1, 7: 1 };
  const roads = O.roads.map(r => {
    let L = r.l || (r.o ? (r.c <= 4 ? 2 : 1) : DEF_L[r.c]);
    let W = r.w >= 3 && r.w < 40 ? r.w : (L >= 2 ? L * 3.05 + 1.0 : (r.o ? 3.6 : (r.c <= 5 ? 4.6 : 4.0)));
    if (r.c === 7) W = Math.min(W, 4.0);
    if (r.s === 'parking_aisle' || r.s === 'drive-through') W = 3.2;
    return { ...r, L, hw: W / 2 };
  });
  // 차도 판정용 격자: 가로등·가로수·신호등·표지판·자판기가 다른 도로의 차도 위에 놓이지 않게 검사
  CWY.grid.clear(); for (const r of roads) for (let k = 0; k < r.n.length - 1; k++) { const sg = [X(r.n[k]), Z(r.n[k]), X(r.n[k + 1]), Z(r.n[k + 1]), r.hw];
    const i0 = Math.floor((Math.min(sg[0], sg[2]) - 10) / 20), i1 = Math.floor((Math.max(sg[0], sg[2]) + 10) / 20), j0 = Math.floor((Math.min(sg[1], sg[3]) - 10) / 20), j1 = Math.floor((Math.max(sg[1], sg[3]) + 10) / 20);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const key = i + ',' + j; let a = CWY.grid.get(key); if (!a) CWY.grid.set(key, a = []); a.push(sg); } }
  // 노드 → 연결 도로
  const deg = new Map(); const arms = new Map();
  roads.forEach((r, ri) => r.n.forEach((ni, k) => { const end = k === 0 || k === r.n.length - 1; deg.set(ni, (deg.get(ni) || 0) + (end ? 1 : 2)); if (!arms.has(ni)) arms.set(ni, []); arms.get(ni).push([ri, k]); }));
  try { cutSetRoads(roads, X, Z); } catch (e) { console.warn('cutSetRoads', e); }
  const isJ = ni => (deg.get(ni) || 0) >= 3;
  const jR = new Map(); // 교차점 반경
  for (const [ni, a] of arms) if (isJ(ni)) { let m = 0; for (const [ri] of a) m = Math.max(m, roads[ri].hw); jR.set(ni, m + 1.2); }
  const crossSet = new Set(O.cross), sigSet = new Set(O.sig);
  // 신호 교차점: 신호 노드에서 25m 이내 교차점
  const sigNear = new Set();
  for (const s of O.sig) for (const [ni] of jR) { const dx = X(s) - X(ni), dz = Z(s) - Z(ni); if (dx * dx + dz * dz < 625) sigNear.add(ni); }

  // ---------- 도로 리본
  const RP = [], RA = [], RS = [], RI = []; // position, aR, aS, index
  const CP = [], CN = []; // curb
  const CW = [], CWA = []; // crosswalk
  const DECK = []; // bridge deck pieces
  const lampItems = [], treeItems = [], poleItems = [], wires = [];
  const TAC = [], FEN = [], fenPosts = [], vend = [];
  const R = rng(99);
  const crossDone = [];
  roads.forEach((r, ri) => {
    // 폴리라인 + 누적거리
    const raw = r.n.map(ni => [X(ni), Z(ni), ni]);
    const pts = [raw[0]];
    for (let i = 1; i < raw.length; i++) {
      const a = raw[i - 1], b = raw[i], d = Math.hypot(b[0] - a[0], b[1] - a[1]); const n = Math.ceil(d / 4);
      for (let k = 1; k <= n; k++) { const t = k / n; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, k === n ? b[2] : -1]); }
    }
    if (pts.length < 2) return;
    const vs = [0]; for (let i = 1; i < pts.length; i++) vs.push(vs[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = vs[vs.length - 1]; if (total < 1) return;
    // 교차점 / 횡단보도 위치
    const js = [], cs = [];
    pts.forEach((p, i) => { if (p[2] >= 0 && isJ(p[2])) js.push([vs[i], p[2]]); if (p[2] >= 0 && crossSet.has(p[2])) cs.push(vs[i]); });
    const stopFor = (jv, jn) => { // 해당 교차점 기준 정지선 거리 (음수=선 없음)
      const Rj = jR.get(jn); let st = Rj;
      for (const c of cs) { const d = Math.abs(c - jv); if (d < Rj + 14 && d > 0.5) st = Math.max(st, d + 2.0 + 1.6); }
      let maxOther = 0; for (const [rj] of arms.get(jn)) if (rj !== ri) maxOther = Math.max(maxOther, 8 - roads[rj].c);
      const minor = (8 - r.c) < maxOther;
      const has = sigNear.has(jn) || cs.some(c => Math.abs(c - jv) < Rj + 14) || minor;
      return (has && r.hw > 2.2) ? st : -st;
    };
    const jStops = js.map(([jv, jn]) => [jv, stopFor(jv, jn)]);
    const y = L_ROAD_Y(r.c);
    const base = RP.length / 3;
    const lefts = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const lx = tz, lz = -tx; lefts.push([lx, lz, tx, tz]);
      let dJ = 1e4, st = 1e4;
      for (const [jv, s] of jStops) { const d = vs[i] - jv; if (Math.abs(d) < Math.abs(dJ)) { dJ = -d; st = s; } }
      for (const sgn of [1, -1]) {
        RP.push(pts[i][0] + lx * r.hw * sgn, y, pts[i][1] + lz * r.hw * sgn);
        RA.push(r.hw * sgn, vs[i], r.hw, dJ); RS.push(st, r.L, r.o, r.c);
      }
      if (i > 0) { const q = base + (i - 1) * 2; RI.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
    // 연석 (교차점 입구 제외)
    if (r.c <= 6 && r.hw > 2) for (let i = 1; i < pts.length; i++) {
      const vm = (vs[i] + vs[i - 1]) / 2; let inJ = false;
      for (const [jv, jn] of js) if (Math.abs(vm - jv) < jR.get(jn) + .5) inJ = true;
      if (inJ) continue;
      for (const sgn of [1, -1]) {
        const p0 = pts[i - 1], p1 = pts[i], l0 = lefts[i - 1], l1 = lefts[i];
        const a0 = [p0[0] + l0[0] * r.hw * sgn, p0[1] + l0[1] * r.hw * sgn], a1 = [p1[0] + l1[0] * r.hw * sgn, p1[1] + l1[1] * r.hw * sgn];
        const b0 = [a0[0] + l0[0] * .2 * sgn, a0[1] + l0[1] * .2 * sgn], b1 = [a1[0] + l1[0] * .2 * sgn, a1[1] + l1[1] * .2 * sgn];
        const h = .14, nx = -l0[0] * sgn, nz = -l0[1] * sgn;
        CP.push(a0[0], y, a0[1], a1[0], y, a1[1], a0[0], h, a0[1], a0[0], h, a0[1], a1[0], y, a1[1], a1[0], h, a1[1]);
        for (let k = 0; k < 6; k++) CN.push(nx, 0, nz);
        CP.push(a0[0], h, a0[1], a1[0], h, a1[1], b0[0], h, b0[1], b0[0], h, b0[1], a1[0], h, a1[1], b1[0], h, b1[1]);
        for (let k = 0; k < 6; k++) CN.push(0, 1, 0);
      }
    }
    // 횡단보도
    for (const cv of cs) {
      const i = vs.findIndex(v => Math.abs(v - cv) < .01); if (i < 0) continue;
      const p = pts[i]; if (crossDone.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 4)) continue; crossDone.push([p[0], p[1], p[2], r, lefts[i][2], lefts[i][3]]);
      const [lx, lz, tx, tz] = lefts[i]; const w = r.hw - .3, yy = y + .012;
      const c = (a, b) => [p[0] + lx * a + tx * b, p[1] + lz * a + tz * b];
      const q = [c(-w, -2), c(w, -2), c(w, 2), c(-w, 2)];
      const A = [[-w, -2], [w, -2], [w, 2], [-w, 2]];
      for (const k of [0, 2, 1, 0, 3, 2]) { CW.push(q[k][0], yy, q[k][1]); CWA.push(A[k][0] + 50, A[k][1]); }
    }
    // 다리: 물 위 구간에 상판 측면 + 난간
    // 다리 난간: 2.5m 조각 단위로, 난간 위치 자체가 물 위일 때만 (교차로·강변도로 한복판에 난간 생기던 문제 수정)
    const wet = (x, z) => (lmAt(x, z) & 1) || isWater(x, z);
    if (waterRings) for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i], L = lefts[i], segL = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const nP = Math.max(1, Math.ceil(segL / 2.5));
      for (let k = 0; k < nP; k++) {
        const t0 = k / nP, t1 = (k + 1) / nP, tm = (t0 + t1) / 2;
        const vm = vs[i - 1] + (vs[i] - vs[i - 1]) * tm;
        if (js.some(([jv, jn]) => Math.abs(vm - jv) < jR.get(jn) + 1)) continue;
        const cx0 = p0[0] + (p1[0] - p0[0]) * tm, cz0 = p0[1] + (p1[1] - p0[1]) * tm;
        if (!wet(cx0, cz0)) continue;
        for (const sgn of [1, -1]) {
          const o = (r.hw + .3) * sgn;
          const ax = p0[0] + (p1[0] - p0[0]) * t0 + L[0] * o, az = p0[1] + (p1[1] - p0[1]) * t0 + L[1] * o;
          const bx = p0[0] + (p1[0] - p0[0]) * t1 + L[0] * o, bz = p0[1] + (p1[1] - p0[1]) * t1 + L[1] * o;
          if (!wet((ax + bx) / 2 + L[0] * sgn * 1.5, (az + bz) / 2 + L[1] * sgn * 1.5)) continue;
          if (cwD((ax + bx) / 2, (az + bz) / 2).d < .15 || cwD(ax, az).d < .1 || cwD(bx, bz).d < .1) continue; // 나란한 다른 차로·교차로 차도를 가로막는 난간 조각 제외
          DECK.push([ax, az, bx, bz, L[0] * sgn, L[1] * sgn]);
        }
      }
    }
    // 점자블록(노란 유도 블록) · 보행자 펜스 · 자판기
    if (r.c <= 4 && r.hw > 2.5) for (let i = 1; i < pts.length; i++) {
      const vm = (vs[i] + vs[i - 1]) / 2;
      if (js.some(([jv, jn]) => Math.abs(vm - jv) < jR.get(jn) + 1.5)) continue;
      const nearC = cs.some(c => Math.abs(vm - c) < 3.2);
      for (const sgn of (r.o ? [r.o] : [1, -1])) {
        const l0 = lefts[i - 1], l1 = lefts[i], p0 = pts[i - 1], p1 = pts[i];
        const q = (p, l, o) => [p[0] + l[0] * o * sgn, p[1] + l[1] * o * sgn];
        const mid = q([(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2], l1, r.hw + 1.5);
        if (lmAt(mid[0], mid[1]) & 5) continue;
        const a0 = q(p0, l0, r.hw + 1.35), a1 = q(p1, l1, r.hw + 1.35), b0 = q(p0, l0, r.hw + 1.65), b1 = q(p1, l1, r.hw + 1.65);
        if (cwD(mid[0], mid[1]).d < 1.2) continue; // 점자블록·펜스가 다른 도로 차도 위로 나오지 않게
        TAC.push(a0[0], .05, a0[1], b0[0], .05, b0[1], a1[0], .05, a1[1], a1[0], .05, a1[1], b0[0], .05, b0[1], b1[0], .05, b1[1]);
        if (r.c <= 3 && !nearC) {
          const f0 = q(p0, l0, r.hw + .35), f1 = q(p1, l1, r.hw + .35);
          if (cwD(f0[0], f0[1]).d < .2 || cwD(f1[0], f1[1]).d < .2 || cwD((f0[0] + f1[0]) / 2, (f0[1] + f1[1]) / 2).d < .2) continue; // 다른 도로 차도에 걸치는 펜스 제외
          FEN.push([f0, f1]);
          const d = Math.hypot(f1[0] - f0[0], f1[1] - f0[1]);
          for (let t = 0; t < d; t += 2) fenPosts.push({ x: f0[0] + (f1[0] - f0[0]) * t / d, z: f0[1] + (f1[1] - f0[1]) * t / d });
        }
      }
    }
    // 가로등 (간선)
    const jNear = v => js.some(([jv, jn]) => Math.abs(v - jv) < jR.get(jn) + 2) || cs.some(c => Math.abs(v - c) < 3);
    const at = v => { let i = 1; while (i < vs.length - 1 && vs[i] < v) i++; const t = (v - vs[i - 1]) / Math.max(1e-6, vs[i] - vs[i - 1]); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t, lefts[i]]; };
    if (r.c <= 4) for (let v = 10; v < total - 2; v += 30) {
      if (jNear(v)) continue;
      const [x, z, l] = at(v);
      for (const sgn of (r.o ? [1, -1] : [1, -1])) {
        const q = cwClear(x + l[0] * (r.hw + .6) * sgn, z + l[1] * (r.hw + .6) * sgn, .45); if (!q) continue; const [px, pz] = q;
        const m = lmAt(px, pz); if (m & 5) continue;
        lampItems.push({ x: px, z: pz, ry: Math.atan2(-l[0] * sgn, -l[1] * sgn) });
        addCollider(px, pz, .2);
      }
    }
    // 가로수 (큰길 보도)
    if (r.c <= 3 || (r.c === 4 && r.L >= 4)) for (let v = 5 + R() * 3; v < total - 2; v += 9 + R() * 2) {
      if (jNear(v)) continue; const vm = (v - 10) % 30; if (Math.abs(vm) < 2.5 || Math.abs(vm - 30) < 2.5) continue;
      const [x, z, l] = at(v);
      for (const sgn of [1, -1]) {
        const off = r.hw + 1.5 + R() * .4; const px = x + l[0] * off * sgn, pz = z + l[1] * off * sgn;
        if (cwD(px, pz).d < 1.1) continue; // 다른 도로 차도 위·바로 옆이면 심지 않음
        const m = lmAt(px, pz); if ((m & 5) || !(m & 2)) continue;
        treeItems.push({ x: px, z: pz, kind: r.c <= 2 ? 1 : 0 });
      }
    }
    // 자판기 (생활도로)
    if ((r.c === 5 || r.c === 6) && total > 30 && R() < .55) {
      const v = 8 + R() * (total - 16); if (!jNear(v)) { const [x, z, l] = at(v); const sgn = ri % 2 ? -1 : 1; const px = x + l[0] * (r.hw + .55) * sgn, pz = z + l[1] * (r.hw + .55) * sgn;
        if (!(lmAt(px, pz) & 1) && cwD(px, pz).d > .5) { vend.push({ x: px, z: pz, ry: Math.atan2(-l[0] * sgn, -l[1] * sgn), c: [0xd8262a, 0x1f5fb0, 0xf2f2f0, 0x2f8a3e][(R() * 4) | 0] }); addCollider(px, pz, .55); } } }
    // 전봇대 + 전선 (생활도로)
    if (false && r.c >= 6 && r.s !== 'parking_aisle' && total > 25 && R() < .3) { // 전봇대·전선 제거(사용자 요청: 실제 도심은 지중화)
      const sgn = ri % 2 ? 1 : -1; let prev = null;
      for (let v = 8 + R() * 8; v < total - 3; v += 36 + R() * 8) {
        if (js.some(([jv, jn]) => Math.abs(v - jv) < jR.get(jn) + .5)) { continue; }
        const [x, z, l] = at(v);
        const px = x + l[0] * (r.hw + .3) * sgn, pz = z + l[1] * (r.hw + .3) * sgn;
        const m = lmAt(px, pz); if (m & 5) { prev = null; continue; }
        const it = { x: px, z: pz, ry: Math.atan2(l[2], l[3]) + (sgn < 0 ? Math.PI : 0), t: R() < .3, sg: sgn };
        poleItems.push(it); addCollider(px, pz, .22);
        if (prev && Math.hypot(prev.x - px, prev.z - pz) < 45) wires.push([prev, it]);
        prev = it;
      }
    }
  });
  // 메쉬 생성
  { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(RP, 3)); g.setAttribute('aR', new THREE.Float32BufferAttribute(RA, 4)); g.setAttribute('aS', new THREE.Float32BufferAttribute(RS, 4));
    const n = new Float32Array(RP.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setIndex(RI);
    const m = new THREE.Mesh(g, roadMat2); m.receiveShadow = true; cityGroup.add(m); world.roadMesh = m; }
  if (CP.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(CP, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(CN, 3)); const m = new THREE.Mesh(g, curbMat); m.receiveShadow = true; cityGroup.add(m); }
  if (CW.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(CW, 3)); g.setAttribute('aC', new THREE.Float32BufferAttribute(CWA, 2)); const n = new Float32Array(CW.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); const m = new THREE.Mesh(g, crossMat); m.renderOrder = 2; cityGroup.add(m); }
  // 다리 측면 + 난간
  if (DECK.length) {
    const pos = [], nrm = [];
    const quad = (a, b, c, d, n) => { pos.push(...a, ...b, ...c, ...a, ...c, ...d); for (let k = 0; k < 6; k++) nrm.push(...n); };
    for (const [ax, az, bx, bz, nx, nz] of DECK) {
      quad([ax, .1, az], [ax, -1.1, az], [bx, -1.1, bz], [bx, .1, bz], [nx, 0, nz]);
      quad([ax, 1.05, az], [ax, .1, az], [bx, .1, bz], [bx, 1.05, bz], [nx, 0, nz]);
      quad([ax, 1.05, az], [bx, 1.05, bz], [bx - nx * .25, 1.05, bz - nz * .25], [ax - nx * .25, 1.05, az - nz * .25], [0, 1, 0]);
      quad([bx - nx * .25, 1.05, bz - nz * .25], [bx - nx * .25, .1, bz - nz * .25], [ax - nx * .25, .1, az - nz * .25], [ax - nx * .25, 1.05, az - nz * .25], [-nx, 0, -nz]);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(pos.flatMap((v, i) => i % 3 === 0 ? [(pos[i] + pos[i + 2]) / 3] : i % 3 === 1 ? [pos[i] / 3] : []), 2));
    const m = new THREE.Mesh(g, concMat); m.castShadow = true; m.receiveShadow = true; cityGroup.add(m);
    for (const [ax, az, bx, bz] of DECK) { addCollider((ax + bx) / 2, (az + bz) / 2, .5); }
  }
  // 점자블록 / 펜스 / 자판기 메쉬
  if (TAC.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(TAC, 3)); const n = new Float32Array(TAC.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xc9a83a, roughness: .85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })); m.receiveShadow = true; cityGroup.add(m); }
  if (FEN.length) { const pos = [], nrm = [];
    for (const [a, b] of FEN) for (const h of [.42, .78]) { const t = .05; pos.push(a[0], h, a[1], b[0], h, b[1], a[0], h + t, a[1], a[0], h + t, a[1], b[0], h, b[1], b[0], h + t, b[1]); const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; for (let k = 0; k < 6; k++) nrm.push(-dz / L, 0, dx / L); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const fm = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: .5, metalness: .3, side: THREE.DoubleSide }); cityGroup.add(new THREE.Mesh(g, fm));
    scatter(MODELS.fencePost, fm, fenPosts, { cull: 300 }); }
  if (vend.length) {
    const vc = document.createElement('canvas'); vc.width = 128; vc.height = 256; const g = vc.getContext('2d'); g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 128, 256); g.fillStyle = '#20252b'; g.fillRect(8, 10, 112, 120);
    const DC = ['#c8312b', '#2f6db5', '#f0b62c', '#3b8c4a', '#e9e9e9', '#7a3b2a', '#e8742a'];
    for (let r2 = 0; r2 < 4; r2++) for (let k = 0; k < 6; k++) { g.fillStyle = DC[(r2 * 3 + k * 5) % DC.length]; g.fillRect(14 + k * 18, 18 + r2 * 28, 12, 20); g.fillStyle = '#9fe36a'; g.fillRect(14 + k * 18, 40 + r2 * 28, 12, 3); }
    g.fillStyle = '#c9ccd0'; g.fillRect(16, 150, 96, 28); g.fillStyle = '#20252b'; g.fillRect(30, 205, 68, 30);
    const vt = new THREE.CanvasTexture(vc); vt.colorSpace = THREE.SRGBColorSpace;
    world.vendFront = new THREE.MeshStandardMaterial({ map: vt, emissiveMap: vt, emissive: 0xffffff, emissiveIntensity: .15, roughness: .4 });
    const body = new THREE.BoxGeometry(.95, 1.83, .72).translate(0, .915, 0);
    const front = new THREE.PlaneGeometry(.85, 1.7).translate(0, .93, .365);
    scatter(body, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .45 }), vend, { cull: 350 });
    scatter(front, world.vendFront, vend.map(v => ({ ...v, c: undefined })), { cull: 350 });
  }
  // 공원·잔디
  { const gp = [], pp = [];
    for (const a of O.areas) { const ring = a.n.map(i => [X(i), Z(i)]);
      { let cx = 0, cz = 0; for (const [x, z] of ring) { cx += x; cz += z; } cx /= ring.length; cz /= ring.length; if (CUSTOM_GROUND().some(P => kgInPoly(cx, cz, P))) continue; } // 사진·항공사진 기반으로 따로 만든 공원은 임의 잔디·나무 생략
      const t = triPoly([ring]); (a.k === 'pitch' ? pp : gp).push(...t);
      if (a.k === 'wood' || a.k === 'park') { // 수목 산포
        let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9; for (const [x, z] of ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
        const area = (maxx - minx) * (maxz - minz); const n = Math.min(400, area / (a.k === 'wood' ? 45 : 140));
        for (let k = 0; k < n; k++) { const x = minx + R() * (maxx - minx), z = minz + R() * (maxz - minz); if (pointInRing(x, z, ring) && !(lmAt(x, z) & 7)) treeItems.push({ x, z, kind: 2 }); }
      } }
    if (gp.length) { const gm = meshFromTris(gp, grassMat, 3, .035); gm.userData.kind = 'grass'; cityGroup.add(gm); }
    if (pp.length) { const pm = meshFromTris(pp, pitchMat, 0, .035); pm.userData.kind = 'grass'; cityGroup.add(pm); } }
  for (let i = 0; i < O.trees.length; i += 2) treeItems.push({ x: O.trees[i], z: O.trees[i + 1], kind: 1 });
  for (const [x, z, r] of CUSTOM_TREES()) if (!(lmAt(x, z) & 7)) treeItems.push({ x, z, fk: r > 4.5 ? 1 : 0, sc: THREE.MathUtils.clamp(r / 2.5, .95, 2.2) }); // 항공사진 수관 위치·크기
  for (const row of O.rows) for (let k = 1; k < row.length; k++) { const a = row[k - 1], b = row[k]; const d = Math.hypot(X(b) - X(a), Z(b) - Z(a)); for (let t = 0; t < d; t += 8) treeItems.push({ x: X(a) + (X(b) - X(a)) * t / d, z: Z(a) + (Z(b) - Z(a)) * t / d, kind: 1 }); }
  // ---------- 나카스 야타이(포장마차) — 위치는 OSM에 개별 등록된 屋台 노드 16곳 그대로(2025 등록, 상호명 포함).
  //  ① 본 거리: 春吉橋 남쪽, 那珂川 강변 보행 구역 '屋台'(OSM way 1123339428, 포장 보도 8m 폭)를 따라 清流公園 쪽으로 13곳
  //  ② 春吉橋 북쪽 강변 3곳(交龍·一平·よっちゃん) — 九州ウォーカー "春吉橋の北側に…交龍" 기사와 일치
  //  (이전 버전 오류: '屋台' 이름이 붙은 노드만 찾아 북쪽 3곳 + 안내 노드만 보고 본 거리 13곳(amenity=pub, 이름에 '屋台' 없음)을 놓쳤음)
  { const YT = [ // [이름, x, z]
      ['中洲屋台 省ちゃん', -221.1, -171.7], ['手作り餃子 武ちゃん', -216.9, -167.2], ['博多赤之助', -213.4, -164.1], ['司', -200.6, -151.8], ['ひでちゃんラーメン', -195.4, -146.1],
      ['中洲十番', -182.5, -135.3], ['小島商店', -180.7, -132.2], ['えんまんや', -176.6, -130.0], ['伸龍', -172.5, -126.8], ['たっちゃん', -169.9, -123.7],
      ['さんゆう', -160.4, -116.7], ['博多ラーメンさんゆう', -155.4, -110.3], ['博多長浜ラーメン大ちゃん', -150.0, -107.3],
      ['鶏白湯おでん 交龍', -66.9, -27.0], ['天ぷらと焼鳥 一平', -57.1, -18.4], ['博多屋台よっちゃん', -53.9, -14.3]];
    const ROWS = [[[-138.5, -94.0], [-228.5, -172.6]], [[-52.5, -6.3], [-71.7, -27.1]]]; // 각 무리의 줄 방향(보행 구역 축 / 강변길)
    const stalls = YT.map(([nm, x, z]) => { const [p0, p1] = z < -60 ? ROWS[0] : ROWS[1]; const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); const ux = (p1[0] - p0[0]) / L, uz = (p1[1] - p0[1]) / L;
      let nx = uz, nz = -ux; let w = 0; for (let d = 4; d <= 16; d += 2) w += (isWater(x + nx * d, z + nz * d) ? 1 : 0) - (isWater(x - nx * d, z - nz * d) ? 1 : 0); if (w < 0) { nx = -nx; nz = -nz; } // n = 강 쪽
      return { x, z, ry: Math.atan2(-nx, -nz) /* 노렌·손님 자리는 보도 쪽, 강이 등 뒤 */, nm }; });
    for (const st of stalls) addCollider(st.x, st.z, 1.5);
    const wood = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: .8 }), tarp = new THREE.MeshStandardMaterial({ color: 0xd9d4c4, roughness: .9, side: THREE.DoubleSide, transparent: true, opacity: .92 });
    const cart = mergeGeoms([[new THREE.BoxGeometry(2.6, .95, 1.5), MT(0, .62, -.3)], [new THREE.BoxGeometry(2.9, .07, .55), MT(0, 1.12, .55)], ...[[-1.35, -1.0], [1.35, -1.0], [-1.35, 1.6], [1.35, 1.6]].map(([x, z]) => [new THREE.BoxGeometry(.07, 2.35, .07), MT(x, 1.18, z)]), [new THREE.CylinderGeometry(.18, .18, .12, 10), MT(-1.0, .12, -.95)], [new THREE.CylinderGeometry(.18, .18, .12, 10), MT(1.0, .12, -.95)]]);
    const bench = mergeGeoms([[new THREE.BoxGeometry(2.6, .06, .35), MT(0, .45, 1.15)], [new THREE.BoxGeometry(.06, .45, .3), MT(-1.1, .22, 1.15)], [new THREE.BoxGeometry(.06, .45, .3), MT(1.1, .22, 1.15)]]);
    const roof = mergeGeoms([[new THREE.BoxGeometry(3.1, .05, 3.0), MT(0, 2.42, .3, .1, 0, 0)]]);
    const noren = mergeGeoms([[new THREE.BoxGeometry(2.9, .6, .02), MT(0, 2.05, 1.62)], [new THREE.BoxGeometry(.02, .6, 2.6), MT(-1.42, 2.05, .3)], [new THREE.BoxGeometry(.02, .6, 2.6), MT(1.42, 2.05, .3)]]);
    const lantern = mergeGeoms([[new THREE.SphereGeometry(.2, 10, 8).scale(1, 1.35, 1), MT(-1.25, 1.62, 1.72)], [new THREE.SphereGeometry(.2, 10, 8).scale(1, 1.35, 1), MT(1.25, 1.62, 1.72)]]);
    scatter(cart, wood, stalls, { cull: 500, group: signGroup }); scatter(bench, wood, stalls, { cull: 400, group: signGroup }); scatter(roof, tarp, stalls, { cull: 500, group: signGroup });
    const norenCols = [0xb4282a, 0x1f3f7a, 0xb4282a, 0x2b2b2b, 0xa8322a, 0x1f3f7a, 0xb4282a, 0x6b2a1f, 0x1f3f7a];
    stalls.forEach((st, i) => { st.c = norenCols[i % norenCols.length]; });
    scatter(noren, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .9, side: THREE.DoubleSide }), stalls, { cull: 500, group: signGroup });
    world.lanternMat = new THREE.MeshStandardMaterial({ color: 0xd8402a, emissive: 0xff5a2a, emissiveIntensity: .3, roughness: .6 });
    scatter(lantern, world.lanternMat, stalls, { cull: 700, group: signGroup });
    // 상호 간판: OSM 노드의 상호명 그대로, 지붕 앞 위 흰 라이트박스 + 검은 글자
    for (const st of stalls) { const nm = st.nm;
      const nx = Math.sin(st.ry), nz = Math.cos(st.ry), x = st.x + nx * 1.62, z = st.z + nz * 1.62;
      const bx = new THREE.Mesh(new THREE.BoxGeometry(2.7, .5, .12), new THREE.MeshStandardMaterial({ color: 0xf4f2ea, emissive: 0xfff4dc, emissiveIntensity: .2, roughness: .6 })); bx.position.set(x, groundY + 2.75, z); bx.rotation.y = st.ry; signGroup.add(bx); (world.heroNight = world.heroNight || []).push(bx.material);
      try { const cv = document.createElement('canvas'), g2 = cv.getContext('2d'); g2.font = '700 96px "Hiragino Sans","Noto Sans JP",sans-serif'; cv.width = Math.ceil(g2.measureText(nm).width) + 30; cv.height = 124; g2.font = '700 96px "Hiragino Sans","Noto Sans JP",sans-serif'; g2.fillStyle = '#1b1b1b'; g2.textBaseline = 'middle'; g2.fillText(nm, 15, 62);
        const m = logo3D(cv, { h: .34, depth: .02, res: 80, dayEI: .1 }); if (m) { const w = m.userData.w || 2; if (w > 2.5) m.scale.setScalar(2.5 / w); mountLogo(m, x + nx * .07, groundY + 2.75, z + nz * .07, nx, nz); } } catch (e) {} }
    world.yatai = stalls; }
  // ---------- 인스턴스 배치
  const TREE_COL = [[0x4f6b33, 0x5d7a3a, 0x6b8442], [0x3f5a2c, 0x4a6632, 0x56713a], [0xc9a23a, 0xb98f2e, 0x7a8a3c]]; // 0 느티 1 녹나무 2 은행(가을)
  const trunks = [], crowns = [];
  { // 구시다 신사 경내 숲 + 대은행나무 — 가로수와 같은 elm 모델 사용 (buildKushida와 같은 기준점)
    treeItems.push({ x: -435, z: 175, fk: 2, sc: 2.4 }); } // 櫛田の銀杏 — OSM 실제 위치
  for (const t of treeItems) {
    if (!t.fk && cwD(t.x, t.z).d < 1.0) continue; // 차도 위·차도 바로 옆 가로수 제외
    const s = t.sc || .8 + R() * .5, ry = R() * 6.28;
    const kind = t.fk !== undefined ? t.fk : t.kind === 1 ? (R() < .35 ? 2 : 0) : t.kind === 2 ? (R() < .6 ? 1 : 0) : (R() < .2 ? 2 : 0);
    const pal = TREE_COL[kind];
    trunks.push({ x: t.x, z: t.z, ry, s }); crowns.push({ x: t.x, z: t.z, ry, s: s * (kind === 1 ? 1.15 : 1), c: pal[(R() * 3) | 0] });
    addCollider(t.x, t.z, .3);
  }
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4a3c, roughness: 1 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .95, vertexColors: true });
  const oldTrees = [...scatter(MODELS.trunk, trunkMat, trunks, { cull: 420, kind: 'tree' }), ...scatter(MODELS.crown, crownMat, crowns, { shadow: true, cull: 480, kind: 'tree' })];
  new GLTFLoader().load('models/elm.glb', g => { // 실제 가로수 모델(느릅나무, 잎 알파카드)로 교체
    try {
      const T = normalizeCar(g.scene, { f: '+z', L: 1, H: 7.2 });
      const items = crowns.map((c, i) => ({ x: c.x, z: c.z, ry: c.ry, s: trunks[i].s * (.85 + (i % 7) * .05), c: c.c }));
      for (const o of oldTrees) { cityGroup.remove(o); const k = world.chunks.indexOf(o); if (k >= 0) world.chunks.splice(k, 1); }
      // 나무를 거리와 상관없이 같은 모습으로: 예전엔 170m 안은 잎 카드 모델(잎이 성겨 가까이선 가지만 앙상), 밖은 덩어리 수관으로 갈아끼워 모습이 바뀌었음.
      // → 잎 카드 모델의 수관 크기에 맞춘 속 수관(덩어리)을 모든 거리에서 함께 그려, 가까이선 '속 수관 + 잎 카드', 멀리선 같은 크기의 속 수관이 보이게 함
      const crownIn = MODELS.crown.clone(); crownIn.scale(.48, .85, .48);
      const leafTone = new THREE.Color(0x8fb06a), W1 = new THREE.Color(0xffffff);
      scatter(crownIn, crownMat, items.map(it => ({ ...it, c: new THREE.Color(it.c).lerp(W1, .7).multiply(leafTone).multiplyScalar(.9).getHex() })), { cull: 520, cell: 150, kind: 'tree' });
      scatter(MODELS.trunk, trunkMat, items.map(it => ({ ...it, c: undefined })), { cull: 420, cullMin: 170, cell: 150, kind: 'tree' }); // 원거리 줄기(가까이선 잎 모델의 실제 줄기)
      T.parts.forEach(pt => {
        const leaf = !!(pt.mat.map && (pt.mat.transparent || pt.mat.alphaTest > 0 || /leaf|leav|foli/i.test(pt.mat.name || '')));
        if (leaf) { pt.mat.transparent = false; pt.mat.alphaTest = .45; pt.mat.side = THREE.DoubleSide; pt.mat.depthWrite = true; pt.mat.color.set(0x8fb06a); pt.mat.envMapIntensity = .3; pt.mat.normalMap = null; }
        pt.mat.roughness = .9; pt.mat.metalness = 0; pt.mat.roughnessMap = null; pt.mat.metalnessMap = null; pt.mat.needsUpdate = true;
        scatter(pt.geo, pt.mat, leaf ? items.map(it => ({ ...it, c: new THREE.Color(it.c).lerp(new THREE.Color(0xffffff), .7).getHex() })) : items.map(it => ({ ...it, c: undefined })), { shadow: leaf, cull: 170, cell: 150, kind: 'tree' });
      });
    } catch (e) { console.warn('elm', e); }
  }, undefined, e => console.warn('elm load', e));
  scatter(MODELS.lampPole, greyMetal, lampItems, { cull: 520 });
  world.lampsMat = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: .4 });
  scatter(MODELS.lampHead, world.lampsMat, lampItems, { cull: 650 });
  scatter(MODELS.pole, poleConc, poleItems, { cull: 480 });
  scatter(MODELS.arms, darkMetal, poleItems, { cull: 300 });
  scatter(MODELS.trans, greyMetal, poleItems.filter(p => p.t), { cull: 300 });
  const pl = poleItems.filter((p, i) => i % 2 === 0); pl.forEach(p => p.lamp = true); scatter(MODELS.poleLamp, world.lampsMat, pl, { cull: 400 });
  // 전선 (현수선)
  { const pos = [];
    for (const [a, b] of wires) {
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1; const px = -dz / d, pz = dx / d;
      for (const [off, h, sag] of [[-.8, 11.25, .55], [0, 11.25, .55], [.8, 11.25, .55], [.6, 10.35, .5], [-.5, 6.8, .7]]) {
        let lx = a.x + px * off, lz = a.z + pz * off, ly = h;
        for (let k = 1; k <= 8; k++) { const t = k / 8; const x = a.x + dx * t + px * off, z = a.z + dz * t + pz * off, y = h - sag * 4 * t * (1 - t); pos.push(lx, ly, lz, x, y, z); lx = x; ly = y; lz = z; }
      }
    }
    if (pos.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cityGroup.add(new THREE.LineSegments(g, wireMat)); } }
  // ---------- 신호등
  const sigItems = [], sigGroups = [];
  const doneSig = [];
  const sigPoints = []; // 교차점 중심 기준으로 정리
  for (const s of O.sig) {
    let jn = null, best = 1e9; for (const [ni] of jR) { const d = Math.hypot(X(s) - X(ni), Z(s) - Z(ni)); if (d < best) { best = d; jn = ni; } }
    const c = best < 25 ? jn : s;
    if (doneSig.includes(c)) continue; doneSig.push(c); sigPoints.push(c);
  }
  for (const c of sigPoints) {
    const a = arms.get(c); if (!a) continue;
    const cx = X(c), cz = Z(c); const ref = []; const R0 = jR.get(c) || 6;
    for (const [ri, k] of a) {
      const r = roads[ri];
      for (const dir of [-1, 1]) {
        const k2 = k + dir; if (k2 < 0 || k2 >= r.n.length) continue;
        let ox = X(r.n[k2]) - cx, oz = Z(r.n[k2]) - cz; const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol; // 교차점에서 바깥쪽
        if (r.o === 1 && dir === 1) continue; if (r.o === -1 && dir === -1) continue; // 일방통행: 들어오는 방향만
        const tx = -ox, tz = -oz; const lx = tz, lz = -tx; // 진입 차량 진행방향/왼쪽
        const q = cwClear(cx + ox * (R0 + 1.5) + lx * (r.hw + .7), cz + oz * (R0 + 1.5) + lz * (r.hw + .7), .45); if (!q) continue; const [px, pz] = q;
        if (lmAt(px, pz) & 5) continue;
        const ang = Math.atan2(ox, oz); let grp = 0;
        if (ref.length === 0) ref.push(ang); else grp = Math.abs(Math.cos(ang - ref[0])) > .7 ? 0 : 1;
        // 모델 로컬 +Z(팔 방향)= 도로 안쪽(-l), 램프 면은 -Z' … 회전: 팔이 도로 쪽을 향하게
        const ry = Math.atan2(-lx, -lz);
        sigItems.push({ x: px, z: pz, ry, grp, ph: (c * 7.3) % 1 });
        addCollider(px, pz, .22);
      }
    }
    if (ref.length) world.sigRef.set(c, { ref: ref[0], ph: (c * 7.3) % 1 });
  }
  scatter(MODELS.sigPole, darkMetal, sigItems.map(s => ({ ...s })));
  const headMat = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: .6, metalness: .3 });
  scatter(MODELS.sigHead, headMat, sigItems.map(s => ({ ...s })));
  const lampMatS = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  world.sigLamps = MODELS.sigLamp.map((g, i) => scatter(g, lampMatS, sigItems.map(s => ({ ...s, c: 0x222222 })), { keep: true }));
  world.sigItems = sigItems;
  try { buildSigns(roads, X, Z, jR, arms, sigPoints, crossDone); } catch (e) { console.warn('signs', e); }
  world.props = { lampItems, treeItems, poleItems };
  world.roads = roads; world.arms = arms; world.jR = jR; world.X = X; world.Z = Z;
  initTraffic(); if (!CC_LITE) initPeds();
  world.ready = true;
  console.log('world', { roads: roads.length, lamps: lampItems.length, trees: treeItems.length, poles: poleItems.length, signals: sigItems.length, cross: crossDone.length });
}
// ------------------------------------------------------------ 일본 차량 모델 (절차적 모델링): 택시·경차·해치백·승합차·버스
// 측면 프로파일을 압출한 뒤, 루프는 좁히고(텀블홈) 평면 모서리는 둥글게 변형해 곡면 차체를 만든다.
function sstep(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function carPart(pts, width, o = {}) {
  const sh = new THREE.Shape(); pts.forEach(([z, y], i) => i ? sh.lineTo(z, y) : sh.moveTo(z, y));
  let g = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: o.bev !== 0, bevelThickness: o.bev ?? .07, bevelSize: o.bev ?? .07, bevelSegments: 3, curveSegments: 6, steps: o.steps || 1 });
  g.translate(0, 0, -width / 2); g.rotateY(-Math.PI / 2);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position; let y0 = 1e9, y1 = -1e9, zl = 0;
  for (let i = 0; i < p.count; i++) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); zl = Math.max(zl, Math.abs(p.getZ(i))); }
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), z = p.getZ(i), h = (y - y0) / (y1 - y0 || 1);
    const k = 1 - (o.tumble || 0) * sstep(o.from ?? .5, 1, h) - (o.round || 0) * Math.pow(Math.abs(z) / (o.L || zl), 4) - (o.bottom || 0) * (1 - sstep(0, .25, h));
    p.setX(i, p.getX(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
const JCAR_SPECS = {
  hatch: { L: 4.3, W: 1.70, body: [[-2.1, .3], [2.08, .3], [2.17, .5], [2.13, .7], [1.6, .86], [1.0, .93], [-1.85, .99], [-2.12, .95], [-2.17, .6]],
    glass: [[1.0, .9], [.12, 1.41], [-1.2, 1.44], [-1.98, 1.02], [-1.9, .94]], roof: [[.2, 1.37], [-1.18, 1.4], [-1.18, 1.47], [.12, 1.44]], wheelR: .31, wb: [1.32, -1.3], lightY: .74, tailY: .9 },
  taxi: { L: 4.4, W: 1.69, body: [[-2.15, .3], [2.12, .3], [2.2, .55], [2.17, .8], [1.4, .97], [-2.1, 1.02], [-2.2, .95], [-2.2, .6]],
    glass: [[1.4, .96], [.78, 1.68], [-1.95, 1.71], [-2.16, 1.06], [-2.1, .99]], roof: [[.82, 1.64], [-1.92, 1.67], [-1.92, 1.74], [.76, 1.71]], wheelR: .31, wb: [1.4, -1.35], lightY: .78, tailY: 1.0 },
  kei: { L: 3.39, W: 1.47, body: [[-1.68, .28], [1.64, .28], [1.7, .55], [1.67, .82], [1.22, 1.0], [-1.65, 1.02], [-1.7, .6]],
    glass: [[1.22, .99], [.85, 1.72], [-1.6, 1.76], [-1.68, 1.03]], roof: [[.88, 1.68], [-1.58, 1.72], [-1.58, 1.8], [.82, 1.76]], wheelR: .28, wb: [1.1, -1.08], lightY: .82, tailY: 1.05 },
  van: { L: 4.7, W: 1.88, body: [[-2.35, .3], [2.3, .3], [2.38, .58], [2.36, 1.02], [2.2, 1.1], [-2.35, 1.12]],
    glass: [[2.2, 1.08], [2.02, 1.88], [-2.3, 1.93], [-2.36, 1.12]], roof: [[2.0, 1.84], [-2.3, 1.89], [-2.3, 1.98], [1.95, 1.94]], wheelR: .32, wb: [1.55, -1.45], lightY: .95, tailY: .95, panel: [[-2.36, 1.12], [-.2, 1.12], [-.2, 1.9], [-2.32, 1.93]] },
  bus: { L: 10.5, W: 2.49, body: [[-5.25, .35], [5.2, .35], [5.28, .8], [5.27, 3.0], [5.0, 3.08], [-5.2, 3.08], [-5.27, 2.9]],
    glass: [[-4.8, 1.35], [5.05, 1.35], [5.25, 1.45], [5.27, 2.72], [-4.9, 2.72]], wheelR: .5, wb: [3.4, -2.6], lightY: .85, tailY: 1.0, gw: 2.53 },
};
function buildJCar(type, detail = false) {
  const S = JCAR_SPECS[type]; const parts = { body: [], glass: [], dark: [], chrome: [], head: [], tail: [], accent: [] };
  const isBus = type === 'bus';
  parts.body.push([carPart(S.body, S.W - .14, { tumble: isBus ? .0 : .04, round: isBus ? .05 : .16, L: S.L / 2, bottom: .04, bev: isBus ? .08 : .08 }), MT()]);
  parts.glass.push([carPart(S.glass, (S.gw || S.W - .3), { tumble: isBus ? 0 : .2, from: .1, round: isBus ? .04 : .12, L: S.L / 2, bev: isBus ? .02 : .05 }), MT()]);
  if (S.roof) parts.body.push([carPart(S.roof, S.W - .42, { tumble: .06, round: .1, L: S.L / 2, bev: .04 }), MT()]);
  if (S.panel) parts.body.push([carPart(S.panel, S.W - .26, { tumble: .12, from: .1, bev: .03 }), MT()]);
  const hw = S.W / 2, fz = S.L / 2;
  // 범퍼·그릴·하부
  parts.dark.push([new THREE.BoxGeometry(S.W - .1, .2, .14), MT(0, .38, fz + .02)], [new THREE.BoxGeometry(S.W - .1, .2, .14), MT(0, .4, -fz - .02)], [new THREE.BoxGeometry(S.W * .5, .14, .05), MT(0, S.lightY - .14, fz + .06)]);
  parts.dark.push([new THREE.BoxGeometry(S.W - .2, .12, S.L - .6), MT(0, .26, 0)]);
  // 라이트
  for (const sx of [1, -1]) {
    parts.head.push([new THREE.BoxGeometry(isBus ? .3 : .34, isBus ? .14 : .1, .06), MT(sx * (hw - .3), S.lightY, fz + .03)]);
    parts.tail.push([new THREE.BoxGeometry(isBus ? .22 : .3, isBus ? .5 : .12, .05), MT(sx * (hw - .22), S.tailY, -fz - .02)]);
    if (!isBus) parts.body.push([new THREE.BoxGeometry(.16, .1, .2), MT(sx * (hw + .03), type === 'van' ? 1.2 : 1.0, (S.glass[0][0]) - .15)]);
  }
  // 바퀴 (타이어 + 휠)
  const wheelGeoms = [];
  for (const z of S.wb) for (const sx of [1, -1]) {
    const t = new THREE.CylinderGeometry(S.wheelR, S.wheelR, .22, detail ? 28 : 16).rotateZ(Math.PI / 2);
    const r = new THREE.CylinderGeometry(S.wheelR * .62, S.wheelR * .62, .23, detail ? 20 : 12).rotateZ(Math.PI / 2);
    const x = sx * (hw - .12);
    wheelGeoms.push({ x, z, sx });
    if (!detail) { parts.dark.push([t, MT(x, S.wheelR, z)]); parts.chrome.push([r, MT(x + sx * .006, S.wheelR, z)]); }
    // 휠 하우스 (어두운 반원통)
    parts.dark.push([new THREE.CylinderGeometry(S.wheelR + .06, S.wheelR + .06, .26, 14, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), MT(x - sx * .02, S.wheelR, z)]);
  }
  // 차종별 장식
  if (type === 'taxi') { parts.accent.push([new THREE.BoxGeometry(.5, .2, .22), MT(0, 1.84, -.3)]); parts.chrome.push([new THREE.BoxGeometry(S.W - .1, .04, .04), MT(0, .99, 0)]); }
  if (isBus) { parts.accent.push([new THREE.BoxGeometry(S.W + .005, .22, S.L - .3), MT(0, 1.1, 0)], [new THREE.BoxGeometry(1.6, .3, .03), MT(0, 2.85, fz + .02)]); }
  const out = {}; for (const k in parts) out[k] = parts[k].length ? mergeGeoms(parts[k]) : null;
  out.wheels = wheelGeoms; out.spec = S;
  return out;
}

// ------------------------------------------------------------ 플레이어 차 (일본 해치백, 고정밀)
function buildPlayerCar() {
  const G = buildJCar('hatch', true);
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xf1efe9, metalness: .25, roughness: .28, clearcoat: 1, clearcoatRoughness: .05 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1118, metalness: .2, roughness: .03, clearcoat: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: .55 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 1, roughness: .25 });
  const holder = new THREE.Group();
  const add = (g, m) => { if (!g) return null; const o = new THREE.Mesh(g, m); o.castShadow = true; holder.add(o); return o; };
  add(G.body, paint); add(G.glass, glass); add(G.dark, dark); add(G.chrome, chrome);
  add(G.head, car.lightM); add(G.tail, car.tailM);
  const S = G.spec; const wheels = [];
  for (const w of G.wheels) {
    const grp = new THREE.Group(); grp.position.set(w.x, S.wheelR, w.z); grp.rotation.order = 'YXZ';
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(S.wheelR, S.wheelR, .22, 28).rotateZ(Math.PI / 2), dark); tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(S.wheelR * .64, S.wheelR * .64, .232, 20).rotateZ(Math.PI / 2), chrome);
    grp.add(tire, rim);
    for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(.03, S.wheelR * 1.1, .05), dark); sp.position.x = w.sx * .118; sp.rotation.x = k / 5 * Math.PI; grp.add(sp); }
    holder.add(grp); wheels.push(grp);
  }
  // 번호판
  const pl = car.children.filter(c => c.material && c.material.map && c.geometry?.type === 'PlaneGeometry' && c.geometry.parameters.width < 1);
  car.children.forEach(ch => { const keep = ch.isLight || ch === car.headlight.target || (ch.geometry?.type === 'PlaneGeometry' && ch.geometry.parameters.width > 2) || pl.includes(ch); if (!keep) ch.visible = false; });
  pl.forEach((p, i) => { p.position.z = p.position.z > 0 ? S.L / 2 + .1 : -S.L / 2 - .1; p.position.y = .5; });
  car.add(holder); car.fw = wheels; car.model = holder;
}

// ------------------------------------------------------------ 교통: 실제 도로를 따라 달리는 차량 (좌측통행, 신호 준수)
const traffic = { cars: [], ways: null, meshes: null };
const CAR_COLS = [0xf2f2ef, 0xf2f2ef, 0x1b1c1e, 0x2a2c30, 0x9da3a8, 0xc3c7cb, 0x7d1e22, 0x22344f, 0xd8d1c0, 0x3a4a3a, 0xf2f2ef, 0x15161a];
function buildCarGeoms() {
  const body = [], dark = [], tail = [], head = [];
  // 세단: 측면 프로파일 압출 (플레이어 차와 같은 방식, 저폴리)
  const prof = new THREE.Shape();
  prof.moveTo(-2.2, .3); prof.lineTo(2.15, .3); prof.quadraticCurveTo(2.3, .32, 2.27, .6); prof.lineTo(2.15, .82); prof.quadraticCurveTo(1.6, .94, 1.0, .96); prof.lineTo(-1.7, .98); prof.quadraticCurveTo(-2.22, .96, -2.24, .68); prof.lineTo(-2.2, .3);
  const sb = new THREE.ExtrudeGeometry(prof, { depth: 1.56, bevelEnabled: true, bevelSize: .1, bevelThickness: .1, bevelSegments: 4, curveSegments: 10 }); sb.translate(0, 0, -.78); sb.rotateY(-Math.PI / 2);
  const cab = new THREE.Shape(); cab.moveTo(-1.4, 0); cab.lineTo(.9, 0); cab.quadraticCurveTo(.5, .46, .15, .48); cab.lineTo(-1.0, .48); cab.quadraticCurveTo(-1.3, .44, -1.4, 0);
  const cg = new THREE.ExtrudeGeometry(cab, { depth: 1.3, bevelEnabled: true, bevelSize: .06, bevelThickness: .06, bevelSegments: 3, curveSegments: 10 }); cg.translate(0, 0, -.65); cg.rotateY(-Math.PI / 2); cg.translate(0, .96, 0);
  const sedanBody = mergeGeoms([[sb, MT()], [new THREE.BoxGeometry(1.3, .05, 1.15), MT(0, 1.46, -.28)], [new THREE.BoxGeometry(.18, .1, .12), MT(.92, 1.0, .75)], [new THREE.BoxGeometry(.18, .1, .12), MT(-.92, 1.0, .75)]]);
  const sedanDark = mergeGeoms([[cg, MT()], [new THREE.BoxGeometry(1.74, .14, 4.46), MT(0, .3, 0)],
    [new THREE.BoxGeometry(1.7, .2, .16), MT(0, .42, 2.28)], [new THREE.BoxGeometry(1.7, .2, .16), MT(0, .45, -2.27)], [new THREE.BoxGeometry(.9, .14, .04), MT(0, .62, 2.36)],
    ...[[.8, 1.4], [-.8, 1.4], [.8, -1.38], [-.8, -1.38]].map(([x, z]) => [new THREE.CylinderGeometry(.33, .33, .23, 20).rotateZ(Math.PI / 2), MT(x, .33, z)])]);
  const sedanTail = mergeGeoms([[new THREE.BoxGeometry(.42, .09, .04), MT(.6, .8, -2.26)], [new THREE.BoxGeometry(.42, .09, .04), MT(-.6, .8, -2.26)]]);
  const sedanHead = mergeGeoms([[new THREE.BoxGeometry(.38, .09, .04), MT(.6, .7, 2.3)], [new THREE.BoxGeometry(.38, .09, .04), MT(-.6, .7, 2.3)]]);
  // 경차(박스형)
  const kp = new THREE.Shape(); kp.moveTo(-1.69, .3); kp.lineTo(1.6, .3); kp.quadraticCurveTo(1.72, .32, 1.7, .75); kp.lineTo(1.55, 1.15); kp.quadraticCurveTo(1.3, 1.8, 1.0, 1.85); kp.lineTo(-1.55, 1.88); kp.quadraticCurveTo(-1.7, 1.86, -1.7, 1.6); kp.lineTo(-1.69, .3);
  const kb = new THREE.ExtrudeGeometry(kp, { depth: 1.3, bevelEnabled: true, bevelSize: .1, bevelThickness: .1, bevelSegments: 4, curveSegments: 10 }); kb.translate(0, 0, -.65); kb.rotateY(-Math.PI / 2);
  const keiBody = mergeGeoms([[kb, MT()]]);
  const keiDark = mergeGeoms([[new THREE.BoxGeometry(1.5, .48, 2.5), MT(0, 1.5, -.3)], [new THREE.BoxGeometry(1.32, .5, .08), MT(0, 1.45, 1.32, -.5, 0, 0)], [new THREE.BoxGeometry(1.52, .12, 3.42), MT(0, .3, 0)],
    ...[[.66, 1.05], [-.66, 1.05], [.66, -1.05], [-.66, -1.05]].map(([x, z]) => [new THREE.CylinderGeometry(.28, .28, .2, 12).rotateZ(Math.PI / 2), MT(x, .28, z)])]);
  const keiTail = mergeGeoms([[new THREE.BoxGeometry(.18, .32, .04), MT(.62, 1.0, -1.7)], [new THREE.BoxGeometry(.18, .32, .04), MT(-.62, 1.0, -1.7)]]);
  const keiHead = mergeGeoms([[new THREE.BoxGeometry(.3, .14, .04), MT(.5, .82, 1.7)], [new THREE.BoxGeometry(.3, .14, .04), MT(-.5, .82, 1.7)]]);
  return [{ body: sedanBody, dark: sedanDark, tail: sedanTail, head: sedanHead, len: 4.45 }, { body: keiBody, dark: keiDark, tail: keiTail, head: keiHead, len: 3.4 }];
}
const N_CARS = 110;
function initTraffic() {
  const roads = world.roads, X = world.X, Z = world.Z;
  traffic.ways = roads.map(r => {
    if (r.c > 5 || r.s === 'parking_aisle') return null;
    const p = r.n.map(i => [X(i), Z(i)]); const v = [0];
    for (let i = 1; i < p.length; i++) v.push(v[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    const L = r.L, two = !r.o;
    const lane = two ? Math.max(1.5, (r.hw - .4) / Math.max(1, Math.floor(L / 2)) * .5) : 0;
    return { r, p, v, total: v[v.length - 1], lane };
  });
  const TYPES = ['taxi', 'crown', 'kei', 'prius', 'van', 'bus'], WEIGHT = [.15, .1, .27, .3, .11, .07];
  const PROC = { taxi: 'taxi', crown: 'taxi', kei: 'kei', prius: 'hatch', van: 'van', bus: 'bus' };
  const R = rng(4242); const C = new THREE.Color();
  const assign = []; for (let i = 0; i < N_CARS; i++) { let r = R(), t = 0; while (t < TYPES.length - 1 && r > WEIGHT[t]) { r -= WEIGHT[t]; t++; } assign.push(t); }
  const counts = TYPES.map((_, t) => assign.filter(a => a === t).length);
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .32, metalness: .35, clearcoat: .8, clearcoatRoughness: .08 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d1218, roughness: .05, metalness: .6 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: .6 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xbfc3c8, metalness: 1, roughness: .3 });
  traffic.tailMat = new THREE.MeshBasicMaterial({ color: 0x8a1010 });
  traffic.headMat = new THREE.MeshBasicMaterial({ color: 0xd8d6cf });
  const accentMat = { taxi: new THREE.MeshStandardMaterial({ color: 0xf2c230, emissive: 0x6a4a00, roughness: .5 }), bus: new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: .5 }) };
  traffic.meshes = TYPES.map((tp, t) => {
    const G = buildJCar(PROC[tp]); const n = Math.max(1, counts[t]);
    const m = { keys: [], len: G.spec.L, type: tp, n };
    const mk = (k, geo, mat) => { if (!geo) return; const im = new THREE.InstancedMesh(geo, mat, n); im.frustumCulled = false; im.castShadow = k === 'body'; scene.add(im); m[k] = im; m.keys.push(k); };
    mk('body', G.body, bodyMat); mk('glass', G.glass, glassMat); mk('dark', G.dark, darkMat); mk('chrome', G.chrome, chromeMat); mk('head', G.head, traffic.headMat); mk('tail', G.tail, traffic.tailMat);
    if (G.accent) mk('accent', G.accent, accentMat[tp] || chromeMat);
    return m;
  });
  const slots = TYPES.map(() => 0);
  const COLS = { taxi: [0x1c2742, 0x1c2742, 0x14161a], crown: [0x14161a], bus: [0xf2f2ee], van: [0xf2f2ee, 0xf2f2ee, 0xc9ccd0], kei: [0xf2f2ee, 0xe9dcc4, 0x9fb7c9, 0x1b1c1e, 0xb7c4a6, 0xd6d6d2], prius: CAR_COLS };
  for (let i = 0; i < N_CARS; i++) {
    const type = assign[i], slot = slots[type]++; const tp = TYPES[type]; const pal = COLS[tp];
    traffic.meshes[type].body.setColorAt(slot, C.set(pal[(R() * pal.length) | 0]));
    traffic.cars.push({ type, slot, w: -1, dir: 1, s: 0, v: 0, vmax: (tp === 'bus' ? 7 : 8) + R() * 5, x: 0, z: 0, h: 0, alive: false, len: traffic.meshes[type].len });
  }
  traffic.meshes.forEach(m => m.body.instanceColor.needsUpdate = true);
  loadCarModels().then(models => { // 실제 3D 차량 모델로 교체
    traffic.meshes.forEach((m, t) => {
      const M = models[m.type]; if (!M) return;
      for (const k of m.keys) { scene.remove(m[k]); m[k].dispose(); delete m[k]; }
      m.keys = [];
      M.parts.forEach((pt, i) => { const im = new THREE.InstancedMesh(pt.geo, pt.mat, m.n); im.frustumCulled = false; im.castShadow = i < 2; im.receiveShadow = false; scene.add(im); const k = 'p' + i; m[k] = im; m.keys.push(k); });
      m.len = M.len; m.real = true; traffic.cars.forEach(c => { if (c.type === t) c.len = M.len; });
    });
    traffic.models = models;
    try { usePlayerModel(models[playerCarKey] || models.prius); } catch (e) { console.warn('player model', e); }
    try { renderCarThumbs(models); } catch (e) {}
  }).catch(e => console.warn('car models', e));
}
// ------------------------------------------------------------ 실제 차량 3D 모델 (models/*.glb) 정규화: 길이·전방(+Z)·지면 맞춤 + 재질별 병합
const CAR_MODEL_SPEC = { taxi: { f: '+x', L: 4.4 }, crown: { f: '+z', L: 4.7 }, kei: { f: '+x', L: 3.4 }, prius: { f: '-z', L: 4.48 }, van: { f: '-z', L: 4.7 }, bus: { f: '-x', L: 10.5 } };
let carModelsP = null;
function loadCarModels() {
  if (carModelsP) return carModelsP;
  const L = new GLTFLoader();
  carModelsP = Promise.all(Object.keys(CAR_MODEL_SPEC).map(k => new Promise(res => L.load('models/' + k + '.glb', g => res([k, g]), undefined, () => res([k, null]))))).then(list => {
    const out = {};
    for (const [k, g] of list) { if (!g) continue; try { out[k] = normalizeCar(g.scene, CAR_MODEL_SPEC[k]); } catch (e) { console.warn('normalize', k, e); } }
    return out;
  });
  return carModelsP;
}
function normalizeCar(root, spec) {
  root.updateMatrixWorld(true);
  const meshes = []; root.traverse(o => { if (o.isMesh && o.visible) meshes.push(o); });
  const info = meshes.map(o => { const b = new THREE.Box3().setFromObject(o); const sz = b.getSize(new THREE.Vector3()); return { o, b, c: b.getCenter(new THREE.Vector3()), vol: Math.max(sz.x, .01) * Math.max(sz.y, .01) * Math.max(sz.z, .01) }; });
  info.sort((a, b) => b.vol - a.vol);
  const body = info[0]; const bs = body.b.getSize(new THREE.Vector3()); const R0 = Math.max(bs.x, bs.z) * .75;
  const bx = body.b.clone().expandByVector(bs.clone().multiplyScalar(.04));
  const keep = info.filter(i => Math.hypot(i.c.x - body.c.x, i.c.z - body.c.z) < R0 && Math.abs(i.c.y - body.c.y) < R0 && (spec.H || (i.c.x >= bx.min.x && i.c.x <= bx.max.x && i.c.z >= bx.min.z && i.c.z <= bx.max.z))); // 차체 밖에 떠 있는 부품(스페어타이어 등) 제거
  const bb = new THREE.Box3(); keep.forEach(i => bb.union(i.b));
  const ctr = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  const ax = spec.f[1], sg = spec.f[0] === '-' ? -1 : 1;
  const len0 = ax === 'x' ? sz.x : sz.z, k = spec.H ? spec.H / sz.y : spec.L / len0;
  const rotY = ax === 'x' ? (sg > 0 ? -Math.PI / 2 : Math.PI / 2) : (sg > 0 ? 0 : Math.PI); // 모델 전방축 → +Z
  const N = new THREE.Matrix4().makeRotationY(rotY).premultiply(new THREE.Matrix4().makeScale(k, k, k));
  N.multiply(new THREE.Matrix4().makeTranslation(-ctr.x, -bb.min.y + .02, -ctr.z));
  const byMat = new Map();
  const BB = body.b.clone().applyMatrix4(N); const bsz = BB.getSize(new THREE.Vector3());
  const lim = { x0: BB.min.x - bsz.x * .1, x1: BB.max.x + bsz.x * .1, z0: BB.min.z - bsz.z * .025, z1: BB.max.z + bsz.z * .025 };
  for (const i of keep) {
    const o = i.o; const mats = Array.isArray(o.material) ? o.material : [o.material];
    let g;
    if (o.isInstancedMesh) { // EXT_mesh_gpu_instancing(바퀴 4개를 인스턴스로 둔 모델) → 인스턴스별로 펼쳐서 제자리에
      const parts = []; const im = new THREE.Matrix4();
      for (let q = 0; q < o.count; q++) { o.getMatrixAt(q, im); let gq = o.geometry.clone(); gq.applyMatrix4(new THREE.Matrix4().multiplyMatrices(N, o.matrixWorld).multiply(im)); if (gq.index) gq = gq.toNonIndexed(); parts.push(gq); }
      g = parts.length > 1 ? mergeGeometries(parts, false) : parts[0];
    } else if (o.isSkinnedMesh) { // 리깅된 바퀴: 뼈 변환을 정점에 구워서 제자리로 (안 하면 바퀴가 몸체와 분리됨)
      g = o.geometry.clone(); o.skeleton.update(); const P = g.attributes.position, v = new THREE.Vector3();
      for (let q = 0; q < P.count; q++) { o.getVertexPosition(q, v); P.setXYZ(q, v.x, v.y, v.z); }
      g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(N, o.matrixWorld)); g.computeVertexNormals();
    } else { g = o.geometry.clone(); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(N, o.matrixWorld)); }
    if (g.index) g = g.toNonIndexed();
    for (const nm of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(nm)) g.deleteAttribute(nm);
    if (!spec.H && !(g.groups.length && mats.length > 1)) { // 차체 밖으로 삐져나온 삼각형(스페어타이어 등) 제거
      const P = g.attributes.position, keepT = []; const tireM = /tire|wheel|rim/i.test(mats[0].name || '') ? 1 : 0;
      for (let t = 0; t < P.count; t += 3) { const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, cz = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3; if (!tireM || (cz >= BB.min.z && cz <= BB.max.z)) keepT.push(t); }
      if (keepT.length < P.count / 3 && keepT.length > 0) { const ng = new THREE.BufferGeometry(); for (const nm in g.attributes) { const A = g.attributes[nm], sz = A.itemSize, arr = new Float32Array(keepT.length * 3 * sz); keepT.forEach((t, j) => { for (let q = 0; q < 3 * sz; q++) arr[j * 3 * sz + q] = A.array[t * sz + q]; }); ng.setAttribute(nm, new THREE.BufferAttribute(arr, sz)); } g = ng; }
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const groups = g.groups.length && mats.length > 1 ? g.groups : [{ start: 0, count: g.attributes.position.count, materialIndex: 0 }];
    for (const gr of groups) {
      const mat = mats[gr.materialIndex] || mats[0];
      let sub = g; if (groups.length > 1) { sub = new THREE.BufferGeometry(); for (const nm in g.attributes) { const A = g.attributes[nm]; sub.setAttribute(nm, new THREE.BufferAttribute(A.array.slice(gr.start * A.itemSize, (gr.start + gr.count) * A.itemSize), A.itemSize)); } }
      sub.clearGroups();
      if (!byMat.has(mat)) byMat.set(mat, []); byMat.get(mat).push(sub);
    }
  }
  const parts = [];
  for (const [mat, gs] of byMat) {
    const geo = gs.length > 1 ? mergeGeometries(gs, false) : gs[0]; if (!geo) continue;
    const m = mat.clone(); if (m.map) m.map.anisotropy = 4; m.envMapIntensity = 1.0;
    if (/light|lamp|head|brake|tail|blink|reverse|lp\b/i.test(mat.name || '') && !/glass/i.test(mat.name || '') || /light/i.test(mat.name || '') && m.map) { // 야간 점등
      if (m.emissive) { m.emissive.set(0xffffff); if (m.map) m.emissiveMap = m.map; m.emissiveIntensity = TIMES[timeIdx].night ? 1.6 : 0; (world.carLightMats = world.carLightMats || []).push(m); } }
    if (m.transparent && m.opacity > .9) m.opacity = .85;
    parts.push({ geo, mat: m, tris: geo.attributes.position.count / 3 });
  }
  parts.sort((a, b) => b.tris - a.tris);
  return { parts, len: spec.L, width: (ax === 'x' ? sz.z : sz.x) * k, height: sz.y * k };
}
function usePlayerModel(M) {
  if (!M || !car.model) return;
  const holder = new THREE.Group();
  for (const pt of M.parts) { const o = new THREE.Mesh(pt.geo, pt.mat); o.castShadow = true; holder.add(o); }
  if (car.realModel) { car.remove(car.realModel); }
  car.model.visible = false; car.add(holder); car.realModel = holder; car.fw = null;
  car.children.forEach(ch => { if (ch.geometry?.type === 'PlaneGeometry' && ch.geometry.parameters.width < 1) ch.visible = false; });
}
function sigStateAt(jn, ox, oz) { // 교차점 jn 에 바깥방향(ox,oz)에서 진입하는 차량의 신호: 0 청 1 황 2 적 / -1 신호없음
  const sr = world.sigRef.get(jn); if (!sr) return -1;
  const ang = Math.atan2(ox, oz); const grp = Math.abs(Math.cos(ang - sr.ref)) > .7 ? 0 : 1;
  const t = timeU.value; const tt = ((t / 24 + sr.ph) % 1) * 24; const tg = grp ? (tt + 12) % 24 : tt;
  return tg < 9 ? 0 : tg < 12 ? 1 : 2;
}
function wayPos(W, s, dir) {
  const v = W.v, p = W.p; let i = 1; while (i < v.length - 1 && v[i] < s) i++;
  const a = p[i - 1], b = p[i], t = THREE.MathUtils.clamp((s - v[i - 1]) / Math.max(1e-6, v[i] - v[i - 1]), 0, 1);
  let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
  const fx = tx * dir, fz = tz * dir; // 진행 방향
  const lx = fz, lz = -fx; // 진행 방향 왼쪽 (좌측통행)
  const off = W.lane;
  return [a[0] + (b[0] - a[0]) * t + lx * off, a[1] + (b[1] - a[1]) * t + lz * off, Math.atan2(fx, fz)];
}
function spawnCar(car, cx, cz, near) {
  if (CC_LITE) return false; // 깨끗한 맵: 다른 차를 길에 내보내지 않음(내 차 모델·차도 정보는 그대로 불러옴)
  const ways = traffic.ways; const R = Math.random;
  for (let tries = 0; tries < 40; tries++) {
    const wi = (R() * ways.length) | 0; const W = ways[wi]; if (!W || W.total < 30) continue;
    const s = R() * W.total; const [x, z] = wayPos(W, s, 1);
    const d = Math.hypot(x - cx, z - cz); if (d < (car.spawned ? 250 : 45) || d > 430) continue;
    const r = W.r; let dir = r.o === -1 ? -1 : r.o === 1 ? 1 : (R() < .5 ? 1 : -1);
    Object.assign(car, { w: wi, dir, s, v: car.vmax * .7, alive: true, spawned: true });
    return true;
  }
  car.alive = false; return false;
}
function nextWay(car) {
  const W = traffic.ways[car.w], r = W.r;
  const endK = car.dir > 0 ? r.n.length - 1 : 0; const jn = r.n[endK];
  const cand = [];
  for (const [rj, k] of world.arms.get(jn) || []) {
    if (rj === car.w) continue; const W2 = traffic.ways[rj]; if (!W2) continue; const r2 = W2.r;
    if (k < r2.n.length - 1 && r2.o !== -1) cand.push([rj, 1, W2.v[k]]);
    if (k > 0 && r2.o !== 1) cand.push([rj, -1, W2.v[k]]);
  }
  if (!cand.length) { car.dir *= -1; return; } // 막다른 길: 유턴
  const c = cand[(Math.random() * cand.length) | 0];
  car.w = c[0]; car.dir = c[1]; car.s = c[2];
}
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _P = new THREE.Vector3(), _S = new THREE.Vector3(1, 1, 1), _E = new THREE.Euler();
function updateTraffic(dt) {
  if (!traffic.ways) return;
  const cx = state.driving ? state.x : camera.position.x, cz = state.driving ? state.z : camera.position.z;
  // 같은 도로·방향 차량 정렬 (차간거리)
  const lanes = new Map();
  for (const c of traffic.cars) { if (!c.alive) continue; const k = c.w * 2 + (c.dir > 0 ? 1 : 0); if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push(c); }
  for (const arr of lanes.values()) { arr.sort((a, b) => (a.s - b.s) * a.dir); for (let i = 0; i < arr.length; i++) arr[i].lead = arr[i + 1] || null; }
  for (const car of traffic.cars) {
    const m = traffic.meshes[car.type];
    if (!car.alive || Math.hypot(car.x - cx, car.z - cz) > 450) { if (!spawnCar(car, cx, cz, car.alive)) { _M.makeScale(0, 0, 0); for (const k of m.keys) m[k].setMatrixAt(car.slot, _M); continue; } const [x, z, h] = wayPos(traffic.ways[car.w], car.s, car.dir); car.x = x; car.z = z; car.h = h; }
    const W = traffic.ways[car.w], r = W.r;
    const dEnd = car.dir > 0 ? W.total - car.s : car.s;
    let target = car.vmax * (r.c <= 3 ? 1.15 : r.c >= 5 ? .7 : 1);
    // 신호
    const jn = r.n[car.dir > 0 ? r.n.length - 1 : 0];
    const stopD = (world.jR.get(jn) || 4) + 3.5;
    if (world.sigRef.has(jn) && dEnd > stopD - 1.5 && dEnd < 60) {
      const k2 = car.dir > 0 ? r.n.length - 2 : 1; const X = world.X, Z = world.Z;
      let ox = X(r.n[k2]) - X(jn), oz = Z(r.n[k2]) - Z(jn); const ol = Math.hypot(ox, oz) || 1;
      const st = sigStateAt(jn, ox / ol, oz / ol);
      if (st === 2 || (st === 1 && dEnd - stopD > 6)) target = Math.min(target, Math.max(0, (dEnd - stopD) * .6));
    }
    // 앞차
    if (car.lead) { const gap = Math.abs(car.lead.s - car.s) - (car.lead.len + car.len) / 2 - 2.5; target = Math.min(target, Math.max(0, gap * .7)); }
    // 플레이어 차
    const fx = Math.sin(car.h), fz = Math.cos(car.h); const px = state.x - car.x, pz = state.z - car.z; const ahead = px * fx + pz * fz, side = Math.abs(px * fz - pz * fx);
    if (state.driving && ahead > 0 && ahead < 16 && side < 2.2) target = Math.min(target, Math.max(0, (ahead - 6) * .6));
    car.v += THREE.MathUtils.clamp(target - car.v, -7 * dt, 2.6 * dt);
    car.s += car.v * dt * car.dir;
    if (car.s > W.total || car.s < 0) { nextWay(car); }
    const [x, z, h] = wayPos(traffic.ways[car.w], THREE.MathUtils.clamp(car.s, 0, traffic.ways[car.w].total), car.dir);
    car.x = x; car.z = z;
    let dh = h - car.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); car.h += dh * Math.min(1, dt * 8);
    if (!m.real) { const i = car.slot; _E.set(0, car.h, 0); _Q.setFromEuler(_E); _P.set(car.x, dynY() + .07, car.z); _M.compose(_P, _Q, _S); for (const k of m.keys) m[k].setMatrixAt(i, _M); }
  }
  // 실제 모델: 가까운 차만 앞쪽 인스턴스에 몰아서 그림 (먼 차는 정점 처리도 안 함)
  for (const m of traffic.meshes) { if (!m.real) continue; m.vis = 0; }
  for (const car of traffic.cars) { const m = traffic.meshes[car.type]; if (!m.real || !car.alive) continue; const dx = car.x - cx, dz = car.z - cz; if (dx * dx + dz * dz > 240 * 240) continue;
    _E.set(0, car.h, 0); _Q.setFromEuler(_E); _P.set(car.x, dynY(), car.z); _M.compose(_P, _Q, _S); const i = m.vis++; for (const k of m.keys) m[k].setMatrixAt(i, _M); }
  for (const m of traffic.meshes) { if (!m.real) continue; for (const k of m.keys) m[k].count = m.vis; }
  for (const m of traffic.meshes) { for (const k of m.keys) m[k].instanceMatrix.needsUpdate = true; }
}
function trafficHit(x, z, r) { // 플레이어 충돌용
  for (const c of traffic.cars) { if (!c.alive) continue; const fx = Math.sin(c.h), fz = Math.cos(c.h);
    const hl = c.len / 2 - .9; for (let o = -hl; o <= hl + .01; o += Math.max(.5, hl / 2)) { const dx = x - (c.x + fx * o), dz = z - (c.z + fz * o); if (dx * dx + dz * dz < (r + (c.len > 8 ? 1.25 : .95)) ** 2) return c; } }
  return null;
}

// ------------------------------------------------------------ 보행자: 실제 사람 모델(스킨드 메시) + 걷기 애니메이션
const peds = { list: [], ready: false, pools: [], clips: {} };
const N_PEDS = 150, PED_NEAR = 75;
const PED_SRC = 'https://raw.githubusercontent.com/mrdoob/three.js/r181/examples/models/gltf/';
function initPeds() {
  const R = rng(777);
  for (let i = 0; i < N_PEDS; i++) peds.list.push({ w: -1, dir: 1, s: 0, side: 1, v: 1.05 + R() * .45, alive: false, x: 0, z: 0, y: 0, h: 0, sc: .93 + R() * .12, mt: i % 3 === 0 ? 0 : 1, tint: (R() * 1000) | 0, slot: null, hit: null });
  const L = new GLTFLoader();
  const ld = f => new Promise((res, rej) => L.load(PED_SRC + f, res, undefined, rej));
  Promise.all([ld('Soldier.glb'), ld('Michelle.glb'), ld('readyplayer.me.glb')]).then(([sol, mic, rpm]) => {
    const strip = (clip, ren) => { const c = clip.clone(); c.tracks = c.tracks.filter(t => !t.name.endsWith('.position') && !/Hips\.quaternion$/.test(t.name)); if (ren) c.tracks.forEach(t => { t.name = t.name.replace('mixamorig', ''); }); return c; };
    const walk = sol.animations.find(a => a.name === 'Walk'), idle = sol.animations.find(a => a.name === 'Idle');
    const models = [
      { scene: mic.scene, walk: strip(walk), idle: strip(idle), n: 10 },
      { scene: rpm.scene, walk: strip(walk, true), idle: strip(idle, true), n: 14 },
    ];
    const TOPS = [0x2b2f36, 0xe8e4dc, 0x4a5a6e, 0x8b6f52, 0x1f2124, 0xb9b2a5, 0x6d2f34, 0x3e5a48, 0xd8c7a8, 0x252a3a, 0x9aa4ad, 0x51473f];
    const BOTS = [0x1d1f24, 0x2c3242, 0x4b4740, 0x1a1a1a, 0x5d6470, 0x6b6257];
    models.forEach((M, mi) => {
      M.scene.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(M.scene, true), hgt = Math.max(.5, bb.max.y - bb.min.y);
      const base = 1.0 / hgt, y0 = -bb.min.y;
      const pool = [];
      for (let k = 0; k < M.n; k++) {
        const root = new THREE.Group(), inner = cloneSkinned(M.scene);
        inner.scale.setScalar(base); inner.position.y = y0 * base;
        root.add(inner); root.visible = false; scene.add(root);
        const Rk = rng(31 + k * 7 + mi * 101);
        inner.traverse(o => {
          if (!o.isMesh) return;
          o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const nm = mats.map(m0 => { const m = m0.clone();
            const n = (o.name + ' ' + (m0.name || '')).toLowerCase();
            if (mi === 1 && n.includes('top')) m.color.set(TOPS[(Rk() * TOPS.length) | 0]).multiplyScalar(1.6);
            else if (mi === 1 && n.includes('bottom')) m.color.set(BOTS[(Rk() * BOTS.length) | 0]).multiplyScalar(1.6);
            else if (mi === 0) m.color.setHSL(0, 0, .82 + Rk() * .18);
            m.envMapIntensity = .6; return m; });
          o.material = Array.isArray(o.material) ? nm : nm[0];
        });
        const mixer = new THREE.AnimationMixer(inner);
        const aw = mixer.clipAction(M.walk); aw.play(); aw.time = Rk() * M.walk.duration;
        const ai = mixer.clipAction(M.idle); ai.play(); ai.weight = 0;
        pool.push({ root, inner, mixer, aw, ai, ped: null, shadow: false });
      }
      peds.pools[mi] = pool;
    });
    peds.ready = true;
  }).catch(e => console.warn('ped models', e));
}
// SkeletonUtils.clone 대체 (스킨드 메시 복제)
function cloneSkinned(source) {
  const srcMap = new Map(), clone = source.clone(true);
  const walk = (a, b, f) => { f(a, b); for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i], f); };
  walk(source, clone, (a, b) => srcMap.set(b, a));
  const byName = new Map(); clone.traverse(o => byName.set(o, o));
  const srcToClone = new Map(); walk(source, clone, (a, b) => srcToClone.set(a, b));
  clone.traverse(o => {
    if (!o.isSkinnedMesh) return;
    const src = srcMap.get(o), sk = src.skeleton;
    o.skeleton = sk.clone(); o.bindMatrix.copy(src.bindMatrix);
    o.skeleton.bones = sk.bones.map(bn => srcToClone.get(bn));
    o.bind(o.skeleton, o.bindMatrix);
  });
  return clone;
}
function pedHitTest(x, z, r) {
  for (const p of peds.list) { if (!p.alive || p.hit) continue; const dx = x - p.x, dz = z - p.z; if (dx * dx + dz * dz < (r + .4) ** 2) return p; }
  return null;
}
function knockPed(p, vx, vz, spd) {
  const s = Math.max(4, Math.abs(spd));
  p.hit = { vx: vx * s * .9 + (Math.random() - .5) * 2, vz: vz * s * .9 + (Math.random() - .5) * 2, vy: 2.5 + s * .22, t: 0, spin: (Math.random() - .5) * 10, rx: 0, rz: 0 };
}
function pedPos(W, s, dir, side) {
  const v = W.v, p = W.p; let i = 1; while (i < v.length - 1 && v[i] < s) i++;
  const a = p[i - 1], b = p[i], t = THREE.MathUtils.clamp((s - v[i - 1]) / Math.max(1e-6, v[i] - v[i - 1]), 0, 1);
  let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
  const off = (W.r.hw + 1.7) * side;
  return [a[0] + (b[0] - a[0]) * t + tz * off, a[1] + (b[1] - a[1]) * t - tx * off, Math.atan2(tx * dir, tz * dir)];
}
function updatePeds(dt) {
  if (!traffic.ways) return;
  const cx = state.driving ? state.x : camera.position.x, cz = state.driving ? state.z : camera.position.z;
  const ways = traffic.ways;
  for (const p of peds.list) {
    if (p.hit) { // 차에 치여 날아감 → 쓰러짐 → 잠시 후 사라짐
      const H = p.hit; H.t += dt;
      if (p.y > 0 || H.vy > 0) { p.x += H.vx * dt; p.z += H.vz * dt; p.y += H.vy * dt; H.vy -= 9.8 * dt; H.rx += dt * 7; p.h += H.spin * dt;
        if (p.y <= 0 && H.vy < 0) { p.y = 0; H.vx *= .3; H.vz *= .3; H.vy = H.t < .8 ? Math.abs(H.vy) * .25 : 0; } }
      else { H.vx *= Math.max(0, 1 - dt * 6); H.vz *= Math.max(0, 1 - dt * 6); p.x += H.vx * dt; p.z += H.vz * dt; }
      H.rx = Math.min(H.rx, Math.PI / 2);
      if (H.t > 7) { p.hit = null; p.alive = false; p.y = 0; }
      continue;
    }
    if (!p.alive || Math.hypot(p.x - cx, p.z - cz) > 200) {
      p.alive = false;
      for (let t = 0; t < 25 && !p.alive; t++) {
        const wi = (Math.random() * ways.length) | 0, W = ways[wi]; if (!W || W.total < 20 || W.r.c > 5) continue;
        const s = Math.random() * W.total, side = Math.random() < .5 ? 1 : -1; const [x, z] = pedPos(W, s, 1, side);
        const d = Math.hypot(x - cx, z - cz); if (d < 20 || d > 180) continue;
        const m = lmAt(x, z); if (m & 5) continue;
        { const [c0, c1] = pedPos(W, s, 1, 0); let ox = x - c0, oz = z - c1; const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol; if (lmAt(x + ox * 3.2, z + oz * 3.2) & 2) continue; } // 중앙분리대(양쪽이 차도)에는 사람 배치 안 함
        Object.assign(p, { w: wi, s, side, dir: Math.random() < .5 ? 1 : -1, alive: true, x, z, y: 0 });
      }
      if (!p.alive) continue;
    }
    const W = ways[p.w];
    p.s += p.v * dt * p.dir;
    if (p.s > W.total || p.s < 0) { p.dir *= -1; p.s = THREE.MathUtils.clamp(p.s, 0, W.total); }
    const [x, z, h] = pedPos(W, p.s, p.dir, p.side);
    if (lmAt(x, z) & 5) { p.dir *= -1; }
    p.x = x; p.z = z; let dh = h - p.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); p.h += dh * Math.min(1, dt * 5);
  }
  if (!peds.ready) return;
  // 가까운 보행자에 모델 할당
  for (let mi = 0; mi < peds.pools.length; mi++) {
    const pool = peds.pools[mi];
    const near = peds.list.filter(p => p.alive && p.mt === mi).map(p => [p, (p.x - cx) ** 2 + (p.z - cz) ** 2]).filter(a => a[1] < PED_NEAR * PED_NEAR).sort((a, b) => a[1] - b[1]).slice(0, pool.length).map(a => a[0]);
    const want = new Set(near);
    for (const sl of pool) if (sl.ped && (!want.has(sl.ped) || sl.ped.slot !== sl)) { if (sl.ped.slot === sl) sl.ped.slot = null; sl.ped = null; sl.root.visible = false; }
    for (const p of near) { if (p.slot) continue; const sl = pool.find(q => !q.ped); if (!sl) break; sl.ped = p; p.slot = sl; sl.root.visible = true; sl.aw.time = Math.random() * sl.aw.getClip().duration; }
    for (const sl of pool) {
      const p = sl.ped; if (!p) continue;
      const d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
      sl.root.position.set(p.x, dynY() + p.y, p.z);
      sl.root.rotation.set(0, p.h, 0);
      sl.root.scale.setScalar(1.68 * p.sc);
      if (p.hit) { sl.inner.rotation.x = -p.hit.rx; sl.aw.weight = Math.max(0, 1 - p.hit.t * 3); sl.ai.weight = 0; sl.mixer.update(0); }
      else { sl.inner.rotation.x = 0; sl.aw.weight = 1; sl.aw.timeScale = p.v / 1.25; sl.mixer.update(d2 < 900 ? dt : dt); }
      const sh = d2 < 35 * 35; if (sh !== sl.shadow) { sl.shadow = sh; sl.inner.traverse(o => { if (o.isMesh) o.castShadow = sh; }); }
    }
  }
}
// ------------------------------------------------------------ 도로 표지판 (일본식): 방면 안내 · 속도제한 · 止まれ · 일방통행 · 횡단보도
const SIGN_TEX = {};
function signCanvas(w, h, fn) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); fn(g, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
const JPF = '"Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif';
function buildSignTextures() {
  SIGN_TEX.speed = signCanvas(256, 256, g => { g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 128, 124, 0, 7); g.fill(); g.strokeStyle = '#d42a24'; g.lineWidth = 30; g.beginPath(); g.arc(128, 128, 106, 0, 7); g.stroke(); g.fillStyle = '#1f3f8f'; g.font = `800 112px ${JPF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('40', 128, 136); });
  SIGN_TEX.stop = signCanvas(256, 256, g => { g.fillStyle = '#d42a24'; g.beginPath(); g.moveTo(8, 20); g.lineTo(248, 20); g.lineTo(128, 236); g.closePath(); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 8; g.beginPath(); g.moveTo(26, 30); g.lineTo(230, 30); g.lineTo(128, 214); g.closePath(); g.stroke(); g.fillStyle = '#fff'; g.font = `800 52px ${JPF}`; g.textAlign = 'center'; g.fillText('止まれ', 128, 96); g.font = `700 30px ${JPF}`; g.fillText('STOP', 128, 136); });
  SIGN_TEX.oneway = signCanvas(256, 128, g => { g.fillStyle = '#1f4aa8'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(8, 8, 240, 112); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(40, 56); g.lineTo(170, 56); g.lineTo(170, 32); g.lineTo(226, 64); g.lineTo(170, 96); g.lineTo(170, 72); g.lineTo(40, 72); g.closePath(); g.fill(); g.font = `700 22px ${JPF}`; g.fillText('一方通行', 46, 112); });
  SIGN_TEX.cross = signCanvas(256, 256, g => { g.fillStyle = '#1f4aa8'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(10, 10, 236, 236); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(128, 30); g.lineTo(232, 220); g.lineTo(24, 220); g.closePath(); g.fill(); g.fillStyle = '#111'; g.beginPath(); g.arc(128, 96, 14, 0, 7); g.fill(); g.fillRect(118, 112, 20, 50); g.fillRect(104, 160, 14, 44); g.fillRect(138, 160, 14, 44); for (let i = 0; i < 5; i++) g.fillRect(52 + i * 32, 206, 18, 8); });
  SIGN_TEX.nopark = signCanvas(256, 256, g => { g.fillStyle = '#d42a24'; g.beginPath(); g.arc(128, 128, 124, 0, 7); g.fill(); g.fillStyle = '#1f4aa8'; g.beginPath(); g.arc(128, 128, 96, 0, 7); g.fill(); g.strokeStyle = '#d42a24'; g.lineWidth = 22; g.beginPath(); g.moveTo(60, 60); g.lineTo(196, 196); g.stroke(); });
}
const DESTS = [ // 방면 안내용 실제 지명
  { ja: '天神', en: 'Tenjin', lat: 33.5911, lon: 130.3991 }, { ja: '博多駅', en: 'Hakata Sta.', lat: 33.5897, lon: 130.4207 }, { ja: '中洲', en: 'Nakasu', lat: 33.5932, lon: 130.4052 },
  { ja: '福岡空港', en: 'Fukuoka Airport', lat: 33.5859, lon: 130.4510 }, { ja: '呉服町', en: 'Gofukumachi', lat: 33.5988, lon: 130.4108 }, { ja: '赤坂', en: 'Akasaka', lat: 33.5898, lon: 130.3833 },
  { ja: '薬院', en: 'Yakuin', lat: 33.5817, lon: 130.3987 }, { ja: '博多港', en: 'Hakata Port', lat: 33.6066, lon: 130.4045 }, { ja: '住吉', en: 'Sumiyoshi', lat: 33.5826, lon: 130.4117 },
];
const guideCache = new Map();
function guideTexture(ahead, left, right) {
  const key = [ahead, left, right].map(d => d ? d.ja : '-').join('|'); if (guideCache.has(key)) return guideCache.get(key);
  const t = signCanvas(768, 384, g => {
    g.fillStyle = '#1f4aa8'; g.fillRect(0, 0, 768, 384); g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(10, 10, 748, 364);
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 22; g.lineCap = 'butt';
    // 화살표: 위(직진) + 좌/우
    g.beginPath(); g.moveTo(384, 330); g.lineTo(384, 130); g.stroke(); g.beginPath(); g.moveTo(352, 140); g.lineTo(384, 92); g.lineTo(416, 140); g.closePath(); g.fill();
    if (left) { g.beginPath(); g.moveTo(384, 250); g.lineTo(250, 250); g.stroke(); g.beginPath(); g.moveTo(258, 222); g.lineTo(210, 250); g.lineTo(258, 278); g.closePath(); g.fill(); }
    if (right) { g.beginPath(); g.moveTo(384, 250); g.lineTo(518, 250); g.stroke(); g.beginPath(); g.moveTo(510, 222); g.lineTo(558, 250); g.lineTo(510, 278); g.closePath(); g.fill(); }
    g.textAlign = 'center';
    if (ahead) { g.font = `800 50px ${JPF}`; g.fillText(ahead.ja, 384, 62); g.font = `600 22px ${JPF}`; g.fillText(ahead.en, 550, 62); }
    if (left) { g.font = `800 48px ${JPF}`; g.fillText(left.ja, 110, 236); g.font = `600 22px ${JPF}`; g.fillText(left.en, 110, 272); }
    if (right) { g.font = `800 48px ${JPF}`; g.fillText(right.ja, 658, 236); g.font = `600 22px ${JPF}`; g.fillText(right.en, 658, 272); }
  });
  guideCache.set(key, t); return t;
}
function buildSigns(roads, X, Z, jR, arms, sigPoints, crossDone) {
  buildSignTextures();
  const poleG = new THREE.CylinderGeometry(.04, .04, 2.6, 6).translate(0, 1.3, 0);
  const plate = (w, h, y) => new THREE.PlaneGeometry(w, h).translate(0, y, .05);
  const items = { speed: [], stop: [], oneway: [], cross: [], nopark: [] }, poles = [];
  const R = rng(31337);
  const destXZ = DESTS.map(d => { const p = geo(d.lat, d.lon); return { ...d, x: p.x, z: p.z }; });
  const guides = [];
  const at = (W, v) => { const p = W.p, vv = W.v; let i = 1; while (i < vv.length - 1 && vv[i] < v) i++; const t = (v - vv[i - 1]) / Math.max(1e-6, vv[i] - vv[i - 1]); let tx = p[i][0] - p[i - 1][0], tz = p[i][1] - p[i - 1][1]; const l = Math.hypot(tx, tz) || 1; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t, tx / l, tz / l]; };
  const place = (kind, x, z, fx, fz, side, hw) => { // fx,fz = 차량 진행방향, side: 진행방향 왼쪽(일본: 왼쪽 보도)
    const lx = fz, lz = -fx; const q = cwClear(x + lx * (hw + .7), z + lz * (hw + .7), .4); if (!q) return; const [px, pz] = q;
    if (lmAt(px, pz) & 5) return; const ry = Math.atan2(-fx, -fz); // 표지 앞면이 진행해 오는 차를 향함
    items[kind].push({ x: px, z: pz, ry }); poles.push({ x: px, z: pz }); addCollider(px, pz, .12);
  };
  roads.forEach((r) => {
    const p = r.n.map(i => [X(i), Z(i)]); const v = [0]; for (let i = 1; i < p.length; i++) v.push(v[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    const W = { p, v }, total = v[v.length - 1]; if (total < 20) return;
    const dirs = r.o === 1 ? [1] : r.o === -1 ? [-1] : [1, -1];
    for (const d of dirs) {
      // 속도제한 (간선)
      if (r.c <= 4) for (let s = 40 + R() * 60; s < total - 20; s += 220) { const [x, z, tx, tz] = at(W, d > 0 ? s : total - s); place('speed', x, z, tx * d, tz * d, 1, r.hw); }
      // 일방통행 (진입부)
      if (r.o && r.c >= 4) { const s = 6; const [x, z, tx, tz] = at(W, d > 0 ? s : total - s); place('oneway', x, z, tx * d, tz * d, 1, r.hw); }
      // 주차금지 (생활도로 일부)
      if (r.c >= 5 && total > 60 && R() < .25) { const s = 20 + R() * (total - 40); const [x, z, tx, tz] = at(W, d > 0 ? s : total - s); place('nopark', x, z, tx * d, tz * d, 1, r.hw); }
      // 止まれ: 신호 없는 교차점에 들어가는 하위 도로
      const endN = r.n[d > 0 ? r.n.length - 1 : 0];
      if (jR.has(endN) && !sigPoints.includes(endN) && r.c >= 5) {
        let maxOther = 0; for (const [rj] of arms.get(endN) || []) if (roads[rj] !== r) maxOther = Math.max(maxOther, 8 - roads[rj].c);
        if (maxOther > 8 - r.c) { const s = total - (jR.get(endN) + 2); if (s > 3) { const [x, z, tx, tz] = at(W, d > 0 ? s : total - s); place('stop', x, z, tx * d, tz * d, 1, r.hw); } }
      }
      // 방면 안내판: 신호 교차점 35m 앞, 간선
      if (r.c <= 4 && sigPoints.includes(endN) && total > 50) {
        const s = total - (jR.get(endN) || 8) - 35; if (s > 5) {
          const [x, z, tx, tz] = at(W, d > 0 ? s : total - s); const fx = tx * d, fz = tz * d, lx = fz, lz = -fx;
          let ahead = null, left = null, right = null, ba = 1e9, bl = 1e9, br = 1e9;
          for (const D of destXZ) { const dx = D.x - x, dz = D.z - z, dist = Math.hypot(dx, dz); if (dist < 250) continue; const ca = (dx * fx + dz * fz) / dist, cl = (dx * lx + dz * lz) / dist;
            if (ca > .7) { if (dist < ba) { ba = dist; ahead = D; } } else if (cl > .5) { if (dist < bl) { bl = dist; left = D; } } else if (cl < -.5) { if (dist < br) { br = dist; right = D; } } }
          const gq = cwClear(x + lx * (r.hw + .8), z + lz * (r.hw + .8), .5); if (gq && (ahead || left || right)) guides.push({ x: gq[0], z: gq[1], ry: Math.atan2(-fx, -fz), tex: guideTexture(ahead, left, right), span: r.hw * 2 });
        }
      }
    }
  });
  // 횡단보도 표지 (신호 없는 횡단보도)
  for (const c of crossDone) {
    if (sigPoints.some(sp => Math.hypot(X(sp) - c[0], Z(sp) - c[1]) < 25)) continue;
    const r = c[3]; if (!r) continue; const [tx, tz, hw] = [c[4], c[5], r.hw];
    for (const d of (r.o === 1 ? [1] : r.o === -1 ? [-1] : [1, -1])) place('cross', c[0] - tx * d * 3, c[1] - tz * d * 3, tx * d, tz * d, 1, hw);
  }
  const mat = t => new THREE.MeshStandardMaterial({ map: t, roughness: .5, side: THREE.FrontSide });
  const back = new THREE.MeshStandardMaterial({ color: 0x8d9196, roughness: .6, side: THREE.BackSide });
  const G = { speed: plate(.6, .6, 2.3), stop: plate(.8, .8, 2.25), oneway: plate(.8, .4, 2.35), cross: plate(.6, .6, 2.3), nopark: plate(.6, .6, 2.3) };
  for (const k in items) { if (!items[k].length) continue; scatter(G[k], mat(SIGN_TEX[k]), items[k], { cull: 260, group: signGroup }); scatter(G[k], back, items[k], { cull: 200, group: signGroup }); }
  scatter(poleG, greyMetal, poles, { cull: 260, group: signGroup });
  // 방면 안내판: 기둥 + 가로 팔 + 큰 패널 (도로 위)
  const gpole = new THREE.CylinderGeometry(.13, .16, 7, 10).translate(0, 3.5, 0);
  for (const gd of guides) {
    const grp = new THREE.Group(); grp.position.set(gd.x, 0, gd.z); grp.rotation.y = gd.ry;
    const pole = new THREE.Mesh(gpole, greyMetal); grp.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(.14, .14, Math.min(9, gd.span * .6 + 2)), greyMetal); arm.rotation.y = Math.PI / 2; arm.position.set((Math.min(9, gd.span * .6 + 2)) / 2, 6.6, 0); grp.add(arm); // 기둥은 보도, 팔은 차도 위로
    const panelW = 4.2, ox = Math.min(gd.span * .55, 6.5);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelW / 2), new THREE.MeshStandardMaterial({ map: gd.tex, roughness: .45 })); panel.position.set(ox, 5.6, .08); grp.add(panel);
    const pb = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelW / 2), back); pb.position.set(ox, 5.6, .07); grp.add(pb);
    signGroup.add(grp); addCollider(gd.x, gd.z, .2);
  }
  console.log('signs', Object.fromEntries(Object.entries(items).map(([k, v]) => [k, v.length])), 'guides', guides.length);
}

// ------------------------------------------------------------ 실사 모드: Google Photorealistic 3D Tiles (Cesium ion)
const google = { tiles: null, meshes: [], on: false, mats: [], base: 0 };
// 실사(Google 3D) 위에서 직접 모델링한 히어로 건물 영역은 실사 메시를 지운다(겹침 방지): [xmin, xmax, zmin, zmax]
const heroBoxesU = { value: [[-512, -337, -390, -40], [298, 444, -68, 63], [380, 538, -358, -242], [771, 919, -366, -201], [652, 768, -233, -32], [576, 668, -117, -4], [-1330, -1212, -295, -45], [-1244, -1137, -262, -30], [-1252, -1145, -417, -255], [-455, -323, 111, 238]].map(a => new THREE.Vector4(...a)).concat(Array.from({ length: 2 }, () => new THREE.Vector4(0, 0, 0, 0))) };
let gOffY = 0;
function dynY() { return 0; }
async function initGoogle() {
  let cfg = null; try { cfg = await (await fetch('config.json', { cache: 'no-store' })).json(); } catch (e) { return; }
  const tok = (cfg && cfg.cesiumIonToken || '').trim(); if (!tok || tok.startsWith('PASTE')) return;
  const t = new TilesRenderer();
  t.registerPlugin(new CesiumIonAuthPlugin({ apiToken: tok, assetId: '2275207', autoRefreshToken: true }));
  t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
  t.registerPlugin(new TileCompressionPlugin());
  t.registerPlugin(new UnloadTilesPlugin());
  t.registerPlugin(new ReorientationPlugin({ lat: ORIGIN.lat * D2R, lon: ORIGIN.lon * D2R, height: ORIGIN.h, recenter: true }));
  t.errorTarget = 6;
  t.setCamera(camera); t.setResolutionFromRenderer(camera, renderer);
  t.addEventListener('load-model', ({ scene: s }) => {
    s.traverse(o => {
      if (!o.isMesh) return;
      const old = o.material; const m = new THREE.MeshBasicMaterial({ map: old.map || null, color: googleColor() }); m.map && (m.map.colorSpace = THREE.SRGBColorSpace);
      m.onBeforeCompile = sh => { sh.uniforms.uCut = googleCut; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vGY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGY = (modelMatrix * vec4(position, 1.0)).y;'); sh.uniforms.uLM = lmZones; sh.vertexShader = sh.vertexShader.replace('varying float vGY;', 'varying float vGY; varying vec2 vGXZ;').replace('vGY = (modelMatrix * vec4(position, 1.0)).y;', 'vec4 gw = modelMatrix * vec4(position, 1.0); vGY = gw.y; vGXZ = gw.xz;'); sh.uniforms.uHB = heroBoxesU; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uCut; uniform vec4 uLM[10]; uniform vec4 uHB[12]; varying float vGY; varying vec2 vGXZ;').replace('void main() {', 'void main() {\n bool inLM = false; for (int i = 0; i < 10; i++) { if (uLM[i].z > 0.0 && distance(vGXZ, uLM[i].xy) < uLM[i].z) inLM = true; }\n for (int i = 0; i < 12; i++) { vec4 b = uHB[i]; if (b.y > b.x && vGXZ.x > b.x && vGXZ.x < b.y && vGXZ.y > b.z && vGXZ.y < b.w) discard; }\n if (vGY < (inLM ? 2.6 : uCut)) discard;'); };
      m.customProgramCacheKey = () => 'gcut';
      o.material = m; google.mats.push(m); old.dispose && old.dispose();
      o.castShadow = false; o.receiveShadow = false;
      try { o.geometry.computeBoundsTree(); } catch (e) {}
      google.meshes.push(o);
    });
  });
  t.addEventListener('dispose-model', ({ scene: s }) => { s.traverse(o => { if (!o.isMesh) return; const i = google.meshes.indexOf(o); if (i >= 0) google.meshes.splice(i, 1); const j = google.mats.indexOf(o.material); if (j >= 0) google.mats.splice(j, 1); try { o.geometry.disposeBoundsTree(); } catch (e) {} }); });
  t.addEventListener('load-error', e => console.warn('google tiles', e));
  t.group.position.y = -1.3; // 실사 데이터 지면을 PLATEAU 지면(y=0)에 맞춤
  scene.add(t.group); google.tiles = t;
  setGoogle(true);
  { const d = document.createElement('div'); d.id = 'gattr'; d.style.cssText = 'position:fixed;left:20px;bottom:6px;z-index:40;font:500 10px/1.3 Pretendard,sans-serif;color:rgba(255,255,255,.85);text-shadow:0 1px 2px rgba(0,0,0,.6);pointer-events:none;max-width:60vw'; d.textContent = 'Google'; document.body.appendChild(d); }
  console.log('google 3D tiles on');
}
function toast(msg) { let d = $('cctoast'); if (!d) { d = document.createElement('div'); d.id = 'cctoast'; d.style.cssText = 'position:fixed;left:50%;top:84px;transform:translateX(-50%);z-index:60;padding:11px 16px;background:rgba(17,19,21,.94);color:#F2F2EF;font:500 12.5px Pretendard,sans-serif;letter-spacing:.01em;border:1px solid rgba(242,242,239,.4);transition:opacity .4s;pointer-events:none;white-space:nowrap'; document.body.appendChild(d); } d.textContent = msg; d.style.opacity = 1; clearTimeout(d._t); d._t = setTimeout(() => d.style.opacity = 0, 2200); }
const GCUT = 11; // 이 높이(m) 아래는 자체 거리 모델, 위는 실사 건물
function setGoogle(on) {
  if (!google.tiles) return;
  google.on = on; google.tiles.group.visible = on;
  googleCut.value = on ? GCUT + google.base : -1e5;
  lmZones.value.forEach(v => v.set(0, 0, 0, 0)); // 랜드마크는 히어로 모델이 대신하므로 실사 지면 노출 구역은 쓰지 않음
  facadeUniforms.uTop.value = on ? googleCut.value + .4 : 1e5;
  if ($('gattr')) $('gattr').style.display = on ? 'block' : 'none';
}
function googleColor() { const n = cur.night; return new THREE.Color().setRGB(1 - .78 * n, 1 - .76 * n, 1 - .66 * n).multiplyScalar(TIMES[timeIdx].name === 'SUNSET' ? .92 : 1); }
const gRay = new THREE.Raycaster(); gRay.firstHitOnly = true;
function updateGoogleGround(x, z) {
  if (!google.on || !google.meshes.length) return;
  gRay.set(new THREE.Vector3(x, groundY + 3.2, z), new THREE.Vector3(0, -1, 0)); gRay.far = 12;
  const h = gRay.intersectObjects(google.meshes, false)[0];
  if (h) { const y = h.point.y; if (Math.abs(y - groundY) < 1.6 || !google.calib) { groundY += (y - groundY) * (google.calib ? .25 : 1); google.calib = true; } }
}
function updateGoogleAttr() {
  if (!google.tiles || !$('gattr')) return;
  const a = google.tiles.getAttributions().map(x => x.value).filter(v => typeof v === 'string');
  $('gattr').textContent = 'Google · ' + [...new Set(a.join(';').split(';').map(s => s.trim()).filter(Boolean))].slice(0, 6).join(', ');
}

// ------------------------------------------------------------ 플레이어 차: 실제 자동차 3D 모델로 교체
function loadCarModel() {
  const loader = new GLTFLoader(); loader.setDRACOLoader(draco);
  loader.load('https://cdn.jsdelivr.net/gh/mrdoob/three.js@r181/examples/models/gltf/ferrari.glb', gltf => {
    const m = gltf.scene.children[0] || gltf.scene;
    const body = new THREE.MeshPhysicalMaterial({ color: 0x9e1219, metalness: .9, roughness: .38, clearcoat: 1, clearcoatRoughness: .03 });
    const detail = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 1, roughness: .35 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: .3, roughness: .02, transparent: true, opacity: .55 });
    m.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    const set = (n, mat) => { const o = m.getObjectByName(n); if (o) o.material = mat; };
    set('body', body); for (const n of ['rim_fl', 'rim_fr', 'rim_rr', 'rim_rl', 'trim']) set(n, detail); set('glass', glass);
    const box = new THREE.Box3().setFromObject(m); const size = box.getSize(new THREE.Vector3());
    const len = Math.max(size.x, size.z), k = 4.45 / len; m.scale.multiplyScalar(k);
    m.rotation.y = (size.x > size.z ? Math.PI / 2 : 0) + Math.PI;
    const box2 = new THREE.Box3().setFromObject(m); const c = box2.getCenter(new THREE.Vector3());
    m.position.x -= c.x; m.position.z -= c.z; m.position.y -= box2.min.y;
    const holder = new THREE.Group(); holder.add(m);
    // 기존 단순 모델 숨김 (헤드라이트·그림자만 유지)
    car.children.forEach(ch => { const keep = ch.isLight || ch === car.headlight.target || (ch.geometry?.type === 'PlaneGeometry' && ch.geometry.parameters.width > 2); if (!keep) ch.visible = false; });
    car.add(holder);
    const wheels = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].map(n => m.getObjectByName(n)).filter(Boolean);
    if (wheels.length === 4) { wheels.forEach(w => w.rotation.order = 'YXZ'); car.fw = wheels; }
    car.model = holder;
  }, undefined, e => console.warn('car model', e));
}

// ------------------------------------------------------------ 실제 가게 간판: OSM에 등록된 가게·식당 이름을 그 위치 건물 벽에 단다
const BRAND = [
  [/セブン|7-ELEVEN|7-Eleven/i, { bg: '#ffffff', fg: '#ee7700', label: '7-ELEVEN', stripe: ['#ee7700', '#00a54f', '#e60012'] }],
  [/ファミリーマート|FamilyMart/i, { bg: '#ffffff', fg: '#0068b6', label: 'FamilyMart', stripe: ['#0068b6', '#00a73c'] }],
  [/ローソン|LAWSON/i, { bg: '#1e74c2', fg: '#ffffff', label: 'LAWSON' }],
  [/スターバックス|STARBUCKS/i, { bg: '#00704a', fg: '#ffffff', label: 'STARBUCKS COFFEE' }],
  [/マクドナルド|McDonald/i, { bg: '#d8261d', fg: '#ffc72c', label: "McDonald's" }],
  [/マツモトキヨシ/, { bg: '#ffe100', fg: '#00479d' }], [/吉野家/, { bg: '#f08300', fg: '#1a1a1a' }], [/松屋/, { bg: '#f6c300', fg: '#1b3a8a' }],
  [/ドトール/, { bg: '#f4d313', fg: '#4a2a10' }], [/モスバーガー/, { bg: '#c8102e', fg: '#ffffff' }], [/ダイソー/, { bg: '#e4007f', fg: '#ffffff' }],
  [/まねきねこ/, { bg: '#ffd400', fg: '#d6001c' }], [/東横/, { bg: '#1d3f8a', fg: '#ffffff' }], [/ドラッグイレブン/, { bg: '#e60012', fg: '#ffffff' }],
  [/ほっともっと/, { bg: '#e60012', fg: '#ffffff' }], [/ユニクロ|UNIQLO/i, { bg: '#e60012', fg: '#ffffff' }], [/ビックカメラ/, { bg: '#e60012', fg: '#ffffff' }],
  [/一蘭/, { bg: '#1a1a1a', fg: '#e60012' }], [/一風堂/, { bg: '#111111', fg: '#ffffff' }],
];
const TYPE_STYLE = {
  'a:restaurant': [{ bg: '#2a1f18', fg: '#f3e6cc' }, { bg: '#f2ead8', fg: '#2a1f18' }, { bg: '#7a1d1d', fg: '#ffffff' }],
  'a:pub': [{ bg: '#7a1414', fg: '#ffffff' }, { bg: '#1a1a1a', fg: '#f5d76e' }, { bg: '#f2ead8', fg: '#8a1a1a' }],
  'a:bar': [{ bg: '#111111', fg: '#e8c47a' }, { bg: '#2b1a3a', fg: '#f0d0ff' }],
  'a:cafe': [{ bg: '#efe6d4', fg: '#3b2a1e' }, { bg: '#3b2a1e', fg: '#efe6d4' }],
  'a:fast_food': [{ bg: '#e83a20', fg: '#ffffff' }, { bg: '#f2b200', fg: '#1a1a1a' }],
  't:hotel': [{ bg: '#1d2b44', fg: '#ffffff' }, { bg: '#ffffff', fg: '#1d2b44' }],
  'a:bank': [{ bg: '#ffffff', fg: '#0b3d7a' }], 'a:pharmacy': [{ bg: '#ffffff', fg: '#0a8a3a' }],
  's:clothes': [{ bg: '#111111', fg: '#ffffff' }, { bg: '#ffffff', fg: '#111111' }],
  default: [{ bg: '#ffffff', fg: '#1a1a1a' }, { bg: '#1f2a36', fg: '#ffffff' }, { bg: '#f4f0e6', fg: '#2a2a2a' }],
};
function enToXZ(e, n) { return [o0.x + E_DIR.x * e + N_DIR.x * n, o0.z + E_DIR.z * e + N_DIR.z * n]; }
const signRecs = [];
const sRay = new THREE.Raycaster(); sRay.firstHitOnly = true;
function adjustSigns(cx, cz) { // 근처 간판을 실제 PLATEAU 벽면에 붙인다 (GSI 외곽선과의 오차 보정)
  if (!signRecs.length || !colliders.length) return;
  let n = 0;
  for (const r of signRecs) {
    if (r.done || Math.abs(r.x - cx) > 170 || Math.abs(r.z - cz) > 170) continue;
    sRay.set(new THREE.Vector3(r.x + r.nx * 6, r.y, r.z + r.nz * 6), new THREE.Vector3(-r.nx, 0, -r.nz)); sRay.far = 14;
    const h = sRay.intersectObjects(tileGroups, true)[0];
    r.tries = (r.tries || 0) + 1; if (h || r.tries > 4) r.done = true;
    if (h) { const d = 6 - h.distance + .12; if (Math.abs(d) > 4) continue; // 양수 = 바깥으로 이동 (벽 바깥 12cm에 붙임)
      for (const [g, a, b] of r.parts) { const P = g.attributes.position; for (let i = a; i < b; i++) P.setXYZ(i, P.getX(i) + r.nx * d, P.getY(i), P.getZ(i) + r.nz * d); P.needsUpdate = true; } }
    if (++n > 40) break;
  }
}
// 실제 브랜드 로고(위키미디어 커먼즈) — 편의점 3사 간판(파사드)에 사용
const LOGO_SRC = { '7-ELEVEN': 'e/e0/7-Eleven_logo_2021.svg/960px-7-Eleven_logo_2021.svg.png', FamilyMart: '3/31/FamilyMart_Logo_%282016-%29.svg/960px-FamilyMart_Logo_%282016-%29.svg.png', LAWSON: '2/24/Lawson_logo.svg/960px-Lawson_logo.svg.png' };
const loadLogo = u => new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; const to = setTimeout(() => res(null), 8000); im.onload = () => { clearTimeout(to); res(im); }; im.onerror = () => { clearTimeout(to); res(null); }; im.src = 'https://upload.wikimedia.org/wikipedia/commons/thumb/' + u; });
function fasciaTexture(key, logo) { // 편의점 정면 간판: 1024x160
  const c = document.createElement('canvas'); c.width = 1024; c.height = 160; const g = c.getContext('2d');
  const fit = (im, x, y, w, h) => { const s = Math.min(w / im.width, h / im.height); const dw = im.width * s, dh = im.height * s; return [x + (w - dw) / 2, y + (h - dh) / 2, dw, dh]; };
  if (key === '7-ELEVEN') { // 실제 매장: 흰 띠 + 주황·초록·빨강 가는 줄무늬가 끝까지, 가운데 흰 사각형 안에 7 로고 (글자 없음)
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 160);
    [['#f26f21', 52], ['#00a650', 76], ['#ee1c25', 100]].forEach(([col, y]) => { g.fillStyle = col; g.fillRect(0, y, 1024, 15); });
    g.fillStyle = 'rgba(0,0,0,.10)'; for (let x = 0; x < 1024; x += 205) g.fillRect(x, 0, 2, 160); // 패널 이음새
    g.fillStyle = '#ffffff'; g.fillRect(400, 12, 224, 140); g.strokeStyle = '#cfcfcf'; g.lineWidth = 3; g.strokeRect(401.5, 13.5, 221, 137);
    if (logo) { const r = fit(logo, 412, 20, 200, 124); g.drawImage(logo, ...r); }
  } else if (key === 'FamilyMart') { // 위 굵은 초록 · 가운데 흰 바탕에 파란 로고 · 아래 파란 띠
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 160); g.fillStyle = '#00a040'; g.fillRect(0, 0, 1024, 50); g.fillStyle = '#0a5fb4'; g.fillRect(0, 122, 1024, 38);
    if (logo) { const r = fit(logo, 312, 58, 400, 58); g.drawImage(logo, ...r); }
  } else if (key === 'LAWSON') { // 흰 줄로 칸이 나뉜 파란 띠 + 가운데 흰 박스 안 파란 LAWSON 로고
    const bg = g.createLinearGradient(0, 0, 0, 160); bg.addColorStop(0, '#5c9de6'); bg.addColorStop(1, '#2f74cf'); g.fillStyle = bg; g.fillRect(0, 0, 1024, 160);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 6); g.fillStyle = 'rgba(255,255,255,.75)'; for (let x = 0; x <= 1024; x += 128) g.fillRect(x - 2, 0, 4, 160);
    g.fillStyle = '#1d5db5'; g.fillRect(348, 14, 328, 132); g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.strokeRect(358, 24, 308, 112);
    if (logo) { const t = document.createElement('canvas'); t.width = logo.width; t.height = logo.height; const tg = t.getContext('2d'); tg.drawImage(logo, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = '#ffffff'; tg.fillRect(0, 0, t.width, t.height);
      const r = fit(t, 374, 40, 276, 80); g.drawImage(t, ...r); }
  }
  g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 4; g.strokeRect(2, 2, 1020, 156);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false; return t;
}
async function buildShopSigns() {
  let D; try { D = await (await fetch('data/shops_live.json')).json(); } catch (e) { try { D = await (await fetch('data/shops.json')).json(); } catch (e2) { console.warn('shops', e2); return; } }
  // 실제 로고 테이블 (Wikidata P154 + Commons, 2026-12-01 OSM 기준, 육안 검수 완료)
  let LG = { brands: {}, dept: {} }; try { LG = await (await fetch('data/logos.json')).json(); } catch (e) { console.warn('logos', e); }
  const imgOf = u => new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; const to = setTimeout(() => res(null), 9000); im.onload = () => { clearTimeout(to); try { const t = document.createElement('canvas'); t.width = t.height = 4; t.getContext('2d').drawImage(im, 0, 0, 4, 4); t.getContext('2d').getImageData(0, 0, 1, 1); res(im); } catch (e) { res(null); } }; im.onerror = () => { clearTimeout(to); res(null); }; im.src = u; });
  const needQ = [...new Set(D.map(r => r[6]).filter(q => q && LG.brands[q]))];
  const brandImg = {}, deptImg = {};
  await Promise.all([...needQ.map(async q => { brandImg[q] = await imgOf(LG.brands[q]); }), ...Object.entries(LG.dept || {}).map(async ([k, u]) => { deptImg[k] = await imgOf(u); })]);
  world.logoImgs = { brandImg, deptImg };
  const logos = {}; await Promise.all(Object.entries(LOGO_SRC).map(async ([k, u]) => { logos[k] = await loadLogo(u); }));
  const fasciaQuads = {};
  if (!bldgRings.length) return;
  // 건물 외곽선 → 변(edge) 격자
  const grid = new Map(), CS = 20;
  for (const ring of bldgRings) {
    if (ring.length < 3) continue;
    let area = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
    const ccw = area < 0; // (e,n) 평면에서 반시계
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length]; const de = b[0] - a[0], dn = b[1] - a[1], L = Math.hypot(de, dn); if (L < 2.5) continue;
      let ne = dn / L, nn = -de / L; if (!ccw) { ne = -ne; nn = -nn; }
      { const mx = (a[0] + b[0]) / 2 + ne * .8, my = (a[1] + b[1]) / 2 + nn * .8; if (pointInRing(mx, my, ring)) { ne = -ne; nn = -nn; } }
      const ed = { a, b, L, ne, nn, used: [] };
      const c0 = Math.floor(Math.min(a[0], b[0]) / CS), c1 = Math.floor(Math.max(a[0], b[0]) / CS), r0 = Math.floor(Math.min(a[1], b[1]) / CS), r1 = Math.floor(Math.max(a[1], b[1]) / CS);
      for (let cx = c0; cx <= c1; cx++) for (let cy = r0; cy <= r1; cy++) { const k = cx + ',' + cy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(ed); }
    }
  }
  const nearEdges = (e, n) => { const out = new Set(); const cx = Math.floor(e / CS), cy = Math.floor(n / CS); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = grid.get((cx + i) + ',' + (cy + j)); if (a) a.forEach(x => out.add(x)); } return [...out]; };
  // 간판 텍스처 아틀라스
  const CW = 256, CH = 48, COLS = 8, ROWS = 42, AW = CW * COLS, AH = CH * ROWS;
  const atlases = []; let cur = null, idx = 0;
  const newAtlas = () => { const c = document.createElement('canvas'); c.width = AW; c.height = AH; cur = { c, g: c.getContext('2d'), quads: [] }; atlases.push(cur); idx = 0; };
  newAtlas();
  const JF = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  const drawSign = (text, st, vertical) => {
    if (idx >= COLS * ROWS) newAtlas();
    const ox = (idx % COLS) * CW, oy = Math.floor(idx / COLS) * CH, g = cur.g; idx++;
    g.save(); g.translate(ox, oy); g.beginPath(); g.rect(0, 0, CW, CH); g.clip();
    g.fillStyle = st.bg; g.fillRect(0, 0, CW, CH);
    if (st.stripe) st.stripe.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, CH - 6 - i * 5, CW, 4); });
    g.fillStyle = st.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    let fs = 30; g.font = `800 ${fs}px ${JF}`; const w = g.measureText(text).width; if (w > CW - 16) { fs = Math.max(12, fs * (CW - 16) / w); g.font = `800 ${fs}px ${JF}`; }
    g.fillText(text, CW / 2, CH / 2 + (st.stripe ? -4 : 1));
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 3; g.strokeRect(1.5, 1.5, CW - 3, CH - 3);
    g.restore();
    return { a: cur, u0: ox / AW, v0: oy / AH, u1: (ox + CW) / AW, v1: (oy + CH) / AH };
  };
  // 로고 간판 아틀라스: 셀 512x128 (브랜드당 1번만 그림)
  const logoCells = {}; let LA = null, lidx = 0;
  const isLight = im => { const t = document.createElement('canvas'); t.width = 32; t.height = 32; const g = t.getContext('2d'); g.drawImage(im, 0, 0, 32, 32); const d = g.getImageData(0, 0, 32, 32).data; let s = 0, a = 0; for (let i = 0; i < d.length; i += 4) { const w = d[i + 3] / 255; s += w * (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255; a += w; } return a > 0 && s / a > .86; };
  const drawLogoInto = (g, im, X, Y, W, H) => { const dark = isLight(im); g.fillStyle = dark ? '#1b1b1b' : '#ffffff'; g.fillRect(X, Y, W, H); g.strokeStyle = 'rgba(0,0,0,.28)'; g.lineWidth = 3; g.strokeRect(X + 1.5, Y + 1.5, W - 3, H - 3);
    const pw = W - 28, ph = H - 22, sc = Math.min(pw / im.width, ph / im.height); const dw = im.width * sc, dh = im.height * sc; g.drawImage(im, X + (W - dw) / 2, Y + (H - dh) / 2, dw, dh); };
  const logoCell = (q, im) => { if (logoCells[q]) return logoCells[q];
    if (!LA || lidx >= 64) { const c = document.createElement('canvas'); c.width = 2048; c.height = 2048; LA = { c, g: c.getContext('2d'), quads: [] }; atlases.push(LA); lidx = 0; }
    const ox = (lidx % 4) * 512, oy = Math.floor(lidx / 4) * 128; lidx++; drawLogoInto(LA.g, im, ox, oy, 512, 128);
    return (logoCells[q] = { a: LA, u0: ox / 2048, v0: oy / 2048, u1: (ox + 512) / 2048, v1: (oy + 128) / 2048 }); };
  const bigLogo = (im) => { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const A = { c, g: c.getContext('2d'), quads: [] }; atlases.push(A); drawLogoInto(A.g, im, 0, 0, 1024, 256); return { a: A, u0: 0, v0: 0, u1: 1, v1: 1 }; };
  const R = rng(2024);
  const neonBox = facadeUniforms.uNeon.value;
  const place = (name, st, sx, sz, opt = {}) => {
    const [e, n] = en(new THREE.Vector3(sx, 0, sz));
    let best = null, bs = 1e9;
    for (const ed of nearEdges(e, n)) {
      const ax = ed.a[0], ay = ed.a[1], dx = ed.b[0] - ax, dy = ed.b[1] - ay; let t = ((e - ax) * dx + (n - ay) * dy) / (ed.L * ed.L); t = Math.min(.9, Math.max(.1, t));
      const pe = ax + dx * t, pn = ay + dy * t; const d = Math.hypot(pe - e, pn - n); if (d > (opt.maxD || 22)) continue;
      const [ox, oz] = enToXZ(pe + ed.ne * 3, pn + ed.nn * 3); const m = lmAt(ox, oz); const facesRoad = (m & 2) && !(m & 4);
      const sc = d + (facesRoad ? 0 : 14) - Math.min(ed.L, 20) * .15;
      if (sc < bs) { bs = sc; best = { ed, t, pe, pn }; }
    }
    if (!best) return false;
    const { ed } = best; const w = opt.w || Math.min(ed.L * .8, Math.max(1.8, Math.min(5, name.length * .55 + 1)));
    // 같은 벽면에서 겹치지 않게
    let tpos = best.t * ed.L; const half = w / 2 + .3;
    tpos = Math.min(ed.L - half, Math.max(half, tpos));
    const uy = opt.fascia ? 3.3 : (opt.y || 3.3); // 편의점 파사드는 일반 간판과 같은 층으로 겹침 검사
    for (let k = 0; k < 6 && ed.used.some(([a, b, y]) => tpos + half > a && tpos - half < b && y === uy); k++) tpos += (k % 2 ? -1 : 1) * (k + 1) * w;
    if (tpos < half || tpos > ed.L - half || ed.used.some(([a, b, y]) => tpos + half > a && tpos - half < b && y === uy)) return false;
    ed.used.push([tpos - half, tpos + half, uy]);
    const pe = ed.a[0] + (ed.b[0] - ed.a[0]) * tpos / ed.L + ed.ne * .14, pn = ed.a[1] + (ed.b[1] - ed.a[1]) * tpos / ed.L + ed.nn * .14;
    const [cx, cz] = enToXZ(pe, pn);
    const [tx, tz] = (() => { const [x1, z1] = enToXZ(pe + (ed.b[0] - ed.a[0]) / ed.L, pn + (ed.b[1] - ed.a[1]) / ed.L); return [x1 - cx, z1 - cz]; })();
    let [nx, nz] = (() => { const [x1, z1] = enToXZ(pe + ed.ne, pn + ed.nn); return [x1 - cx, z1 - cz]; })();
    { const fm = lmAt(cx + nx * 2.5, cz + nz * 2.5), bm = lmAt(cx - nx * 2.5, cz - nz * 2.5); if ((fm & 4) && !(bm & 4)) { nx = -nx; nz = -nz; } } // 앞면이 건물 안쪽이면 뒤집기 (거울 글씨 방지)
    const y = opt.y || 3.3, h = opt.h || .62;
    const tex = opt.fascia ? null : opt.logoTex ? opt.logoTex : drawSign(name, st);
    // 바깥(nx,nz)에서 볼 때 텍스트가 바르게 보이도록 오른쪽 방향 계산
    const rx = nz, rz = -nx; // 벽을 바라보는 사람의 오른쪽
    const s = (tx * rx + tz * rz) >= 0 ? 1 : -1; const ux = tx * s, uz = tz * s;
    if (opt.frame) { opt.frame({ cx, cz, nx, nz, ux, uz }); return true; }
    const P = [[cx - ux * w / 2, y - h / 2, cz - uz * w / 2], [cx + ux * w / 2, y - h / 2, cz + uz * w / 2], [cx + ux * w / 2, y + h / 2, cz + uz * w / 2], [cx - ux * w / 2, y + h / 2, cz - uz * w / 2]];
    const rec = { x: cx, y, z: cz, nx, nz, done: false, parts: [] }; signRecs.push(rec);
    if (opt.fascia) (fasciaQuads[opt.fascia] = fasciaQuads[opt.fascia] || []).push({ P, uv: [[0, 1], [1, 1], [1, 0], [0, 0]], n: [nx, 0, nz], rec });
    else tex.a.quads.push({ P, uv: [[tex.u0, tex.v1], [tex.u1, tex.v1], [tex.u1, tex.v0], [tex.u0, tex.v0]], n: [nx, 0, nz], rec });
    if ((!opt.y || opt.fascia) && opt.ty) SF.push({ cx, cz, ux, uz, nx, nz, w: Math.min(ed.L - .2, w + .5), ty: opt.ty, st, rec, name });
    // 나카스 유흥가: 돌출 세로 간판 추가
    if (opt.vert) {
      const vt = drawSign(name.slice(0, 8), st); const vx = cx + nx * .7, vz = cz + nz * .7, vh = 2.4, vw = .5, vy = 5.2;
      // 세로 간판은 벽에 수직: 면의 법선 = 벽 접선(ux,uz), 텍스트는 아래로 흐르도록 uv 회전
      const Q = [[vx - nx * vw, vy - vh / 2, vz - nz * vw], [vx + nx * vw, vy - vh / 2, vz + nz * vw], [vx + nx * vw, vy + vh / 2, vz + nz * vw], [vx - nx * vw, vy + vh / 2, vz - nz * vw]];
      vt.a.quads.push({ P: Q, uv: [[vt.u1, vt.v1], [vt.u1, vt.v0], [vt.u0, vt.v0], [vt.u0, vt.v1]], n: [ux, 0, uz], both: true, rec });
    }
    return true;
  };
  let placed = 0; const SF = [];
  for (const [name, ty, x, z, brand, isWay, qid] of D) {
    if (!name || name.length > 22) continue;
    if (x > -1224 && x < -1134 && z > -264 && z < -30) continue;
    if (/博多千年門|赤煉瓦文化館|貴賓館|天神ビジネスセンター|ブリッククロス|ヒューリック|住友生命FJ/.test(name)) continue;
    if (kgInPoly(x, z, [[734.1, 163.5], [753.8, 221.8], [784.4, 210.5], [752.6, 115.9], [721.4, 125.0]])) continue; // ミーナ天神: 사진에서 읽은 브랜드 판을 buildMina에서 배치 // 실물 모델로 만든 건물: 상자형 간판 대신 모델 자체
    if (x > -1122 && x < -1046 && z > -312 && z < -207) continue; // 西日本シティビル 부지: 1층 점포는 buildNCBBldg에서 상점 유리면에 배치 // 博多口 광장: 지하(B1) 상점 POI·2006년 구 교번 좌표 — 지상 시설물은 buildHakataPlaza에서 실측 배치
    let st = null, label = name;
    for (const [re, s] of BRAND) if (re.test(name) || re.test(brand)) { st = s; if (s.label) label = s.label; break; }
    if (!st) { const arr = TYPE_STYLE[ty] || TYPE_STYLE.default; st = arr[(R() * arr.length) | 0]; }
    if (ty === 's:department_store' || ty === 's:mall') continue;
    const inNeon = x > neonBox.x && x < neonBox.y && z > neonBox.z && z < neonBox.w;
    const fk = LOGO_SRC[label] && logos[label] ? label : null;
    const bim = !fk && qid && brandImg[qid];
    if (!fk && !bim) continue; // 공식 로고가 확인된 실제 브랜드 매장만 간판 표시 — 상호를 임의 글자판으로 만든 가짜 간판 제거
    if (place(label, st, x, z, fk ? { fascia: fk, w: 7.2, h: 1.125, y: 3.62, maxD: isWay ? 35 : 22, ty, sfTy: ty } : bim ? { logoTex: logoCell(qid, bim), w: 3.6, h: .9, maxD: isWay ? 35 : 22, ty } : { vert: inNeon && /a:(pub|bar|karaoke)/.test(ty) && R() < .7, maxD: isWay ? 35 : 22, ty })) placed++;
  }
  // buildStorefronts(SF); — 임의로 만든 가짜 상점 전면(쇼윈도·차양·노렌) 제거
  try { buildUnderpasses(); } catch (e) { console.warn('underpass', e); }
  // ONE FUKUOKA는 tenjin.glb 히어로 모델로 교체 (구 절차적 모델 buildOneFukuoka 미사용)
  try { buildHakataStation(); } catch (e) { console.warn('hakata', e); }
  try { buildKushida(); } catch (e) { console.warn('kushida', e); }
  try { buildCanalCity(); } catch (e) { console.warn('canal', e); }
  try { buildAcros(); } catch (e) { console.warn('acros', e); }
  try { buildHakataHero(); } catch (e) { console.warn('hakataHero', e); }
  try { buildTenjinHero(); } catch (e) { console.warn('tenjinHero', e); }
  try { buildKitteHero(); } catch (e) { console.warn('kitteHero', e); }
  try { buildAsahiBldg(); } catch (e) { console.warn('asahi', e); }
  try { buildHakataPlazaBldgs(); } catch (e) { console.warn('plazaBldgs', e); }
  try { buildHakataPlaza(); } catch (e) { console.warn('plaza', e); }
  try { buildNCBBldg(); } catch (e) { console.warn('ncb', e); }
  for (const [f, n] of [[buildTenjinTwin, 'tenjintwin'], [buildTenjinTaiju, 'tenjintaiju'], [buildTenjinAigan, 'tenjinaigan'], [buildTBC2, 'tbc2'], [buildTBC1, 'tbc1'], [buildOneFk, 'onefk'], [buildBrickCross, 'brickcross'], [buildHulicSquare, 'hulic'], [buildFJ, 'fj'], [buildAkarenga, 'akarenga'], [buildKihinkan, 'kihinkan'], [buildSennenmon, 'sennenmon'], [buildKego, 'kego'], [buildSumiyoshi, 'sumiyoshi'], [buildTenjinPark, 'tenjinpark'], [buildCanalEast, 'canaleast'], [buildDaimyoGC, 'daimyogc'], [buildMina, 'mina'], [buildTenjinCore, 'tenjincore'], [buildGionBridge, 'gionbridge'], [buildTenjinSouth, 'tenjinsouth'], [buildTenjinWest, 'tenjinwest'], [buildTenjinDaimaru, 'tenjindaimaru'], [buildFukuokaCityHall, 'cityhall'], [buildCanalNorth, 'canalnorth'], [buildCanalBizHotel, 'canalbizhotel']]) { try { f(); } catch (e) { console.warn(n, e); } }
  setTimeout(() => { mergeHeroGroups().catch(e => console.warn('merge', e)); setTimeout(() => mergeHeroGroups().catch(e => console.warn('merge2', e)).then(precompileAll), 12000); }, 6000); // 조각 합치기(형상 불변)
  // 백화점·상업시설: 실제 로고를 입체 채널 레터로 (흰 판 없음). 위치·높이·색은 사진 대조:
  //  PARCO 本館: 渡辺通り(천신 교차로) 쪽 동면 최상부 중앙, 검정 — Commons 'Fukuoka Parco Main Bldg the view from Tenjin INT'(2024)
  //  大丸 本館: 渡辺通り 쪽 서면 약 21m, 녹색 마크 + 흰 글자 — 'Fukuoka-Tenjin Daimaru and Nishinippon Watanabe Building'(2015)
  //  三越: 渡辺通り 쪽 유리 커튼월 약 40m, 빨간 글자 — 'Fukuoka Mitsukoshi and Solaria Terminal Building'(2017)
  //  岩田屋: きらめき通り 쪽 캐노피 높이, 파란 IWATAYA — 'View of Iwataya at night'(2013) / ソラリアプラザ: 상부, 흰 글자 — 'Solaria Plaza the SW side from Kego Park'(2023)
  const D3 = [{ k: 'parco', ray: [680, 42.5, -84, 1, 0], h: 3.6 }, { k: 'parco', ray: [751.5, 42.5, -15, 0, -1], h: 3.0 }, /* 大丸 本館 로고는 buildTenjinDaimaru 새 모델에 직접 부착 */
    /* 三越·ソラリアプラザ 로고는 buildTenjinSouth 새 모델에 직접 부착 */
    /* 岩田屋 本館 로고는 buildTenjinWest 새 모델에 직접 부착 */ { k: 'iwataya', at: [814, -232], y: 8.6, h: 1.9, hero: true, dayEI: .25 }];
  { const p = POIS.find(q => q.id === 'riverain'); if (p) D3.push({ k: 'riverain', at: [p.pos.x, p.pos.z], y: 12, h: 2.0 }); }
  const whenTenjin = fn => { let n = 0; const t = () => world.tenjinHero && world.tenjinFixed ? fn([scene.getObjectByName('TenjinCore'), world.tenjinHero].filter(Boolean)) : (++n < 3600 ? setTimeout(t, 500) : 0); t(); };
  for (const e of D3) { const im = deptImg[e.k]; if (!im) continue;
    const build = () => logo3D(im, { h: e.h, crop: e.crop, tint: e.tint, recolorFrom: e.recolorFrom, dayEI: e.dayEI });
    if (e.ray) { whenTenjin(root => { (Array.isArray(root) ? root : [root]).forEach(r => r.updateMatrixWorld(true)); const [x, y, z, dx, dz] = e.ray; const hit = heroWallHit(root, x, groundY + y, z, dx, dz); if (!hit) return; const m = build(); if (m) mountLogo(m, hit.x + hit.nx * .02, hit.y, hit.z + hit.nz * .02, hit.nx, hit.nz); }); continue; }
    place(e.k, { bg: '#fff', fg: '#000' }, e.at[0], e.at[1], { y: e.y, w: e.h * 5, maxD: 70, frame: f => {
      const go = (x, z, nx, nz) => { const m = build(); if (m) mountLogo(m, x, groundY + e.y, z, nx, nz); };
      if (e.hero) whenTenjin(root => { (Array.isArray(root) ? root : [root]).forEach(r => r.updateMatrixWorld(true)); const hit = heroWallHit(root, f.cx + f.nx * 25, groundY + e.y, f.cz + f.nz * 25, -f.nx, -f.nz, 50); hit ? go(hit.x + hit.nx * .02, hit.z + hit.nz * .02, hit.nx, hit.nz) : go(f.cx, f.cz, f.nx, f.nz); });
      else go(f.cx, f.cz, f.nx, f.nz); } }); }
  const LMN = { hakataza: ['博多座', '#7a1414', '#ffffff'] };
  for (const id in LMN) { const p = POIS.find(q => q.id === id); if (!p) continue; const [t, bg, fg] = LMN[id];
    place(t, { bg, fg }, p.pos.x, p.pos.z, { y: 11, h: 1.6, w: Math.min(16, t.length * 1.1 + 2), maxD: 70 }); }
  world.logoImgs = { brandImg, deptImg }; // 하카타역 파사드에서 JR·HANDS 로고 재사용
  // 메쉬 생성
  for (const A of atlases) {
    if (!A.quads.length) continue;
    const pos = [], uv = [], nrm = [];
    const parts = [];
    for (const q of A.quads) {
      const v0 = pos.length / 3;
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...q.P[k]); uv.push(...q.uv[k]); nrm.push(...q.n); }
      if (q.both) for (const k of [0, 2, 1, 0, 3, 2]) { pos.push(...q.P[k]); uv.push(...q.uv[k]); nrm.push(-q.n[0], 0, -q.n[2]); }
      if (q.rec) parts.push([q.rec, v0, pos.length / 3]);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const t = new THREE.CanvasTexture(A.c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false;
    const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: .05, roughness: .5, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -2 });
    world.signMats = world.signMats || []; world.signMats.push(m);
    const mesh = new THREE.Mesh(g, m); signGroup.add(mesh);
    for (const [rec, a, b] of parts) rec.parts.push([g, a, b]);
  }
  for (const key in fasciaQuads) { const Q = fasciaQuads[key]; const pos = [], uv = [], nrm = [], parts = [];
    for (const q of Q) { const v0 = pos.length / 3; for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...q.P[k]); uv.push(...q.uv[k]); nrm.push(...q.n); } parts.push([q.rec, v0, pos.length / 3]); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const t = fasciaTexture(key, logos[key]);
    const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: .05, roughness: .35, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -2 });
    (world.signMats = world.signMats || []).push(m); signGroup.add(new THREE.Mesh(g, m));
    for (const [rec, a, b] of parts) rec.parts.push([g, a, b]); }
  if (world.signMats) world.signMats.forEach(m => m.emissiveIntensity = TIMES[timeIdx].night ? 1.1 : .05);
  console.log('shop signs', placed, 'atlases', atlases.length, 'fascia', Object.fromEntries(Object.entries(fasciaQuads).map(([k, v]) => [k, v.length])), 'logos', Object.keys(logos).filter(k => logos[k]).join(','), 'brandLogos', Object.values(brandImg).filter(Boolean).length + '/' + needQ.length, 'dept', Object.keys(deptImg).filter(k => deptImg[k]).join(','));
}

// ------------------------------------------------------------ 博多口 駅前広場: 실제 시설물 (임의 상가 대신)
//  위치·외곽선: OSM way 폴리곤(2025 OSM) / 높이: PLATEAU 2024 LOD1·2 실측 최고점 − 지반
//  형태·문구: Commons 사진 판독
//   · 지하철 출입구 유리 파빌리온(옥상 녹화, 둘레 경사 유리) — 'Hakata Exit Station Square N from the pedestrian deck of Kitte Hakata 20230725'
//   · 西13 흰 포털형 출입구 + 파란 '地下鉄 Subway' 사인 — 'Hakata Subway Entrance 201103', 'West 13 entrance of Hakata Station (Fukuoka Municipal Subway)'
//   · 택시·버스 승강장 흰 캐노피(가는 원기둥, 천창 띠) — '…the taxi stand … 20230801', 'Hakata-station-bus-stop-a'
//   · 博多駅前警部交番(짙은 회색 패널, ★POLICE) — 'Hakata-ekimae keibu-kōban the NE/NW corner … 20230725'
//   · 博多駅地下駐輪場 출입구(OSM amenity=bicycle_parking, 710대) 유리 파빌리온 + 자전거 안내 기둥
//  출입구 방향 = OSM railway=subway_entrance 노드가 놓인 변 (西13 남향은 사진과 일치 확인)
const FSUB_LOGO = 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Fukuoka_City_Subway_Logo.svg/960px-Fukuoka_City_Subway_Logo.svg.png';
function buildHakataPlaza() {
  const grp = new THREE.Group(); grp.name = 'HAKATA_PLAZA'; const G0 = groundY; const night = [];
  const M = {}; const mat = (k, o) => M[k] || (M[k] = new THREE.MeshStandardMaterial(o));
  const mWhite = mat('w', { color: 0xf1f1ee, roughness: .55, metalness: .05 });
  const mSilver = mat('s', { color: 0xc9cdd0, roughness: .35, metalness: .7 });
  const mConc = mat('c', { color: 0xa9a8a2, roughness: .9 });
  const mGlass = mat('g', { color: 0x58716f, roughness: .04, metalness: .55, transparent: true, opacity: .5, side: THREE.DoubleSide, depthWrite: false });
  const mRoofGl = mat('rg', { color: 0x9fb9b6, roughness: .08, metalness: .45, transparent: true, opacity: .7, side: THREE.DoubleSide });
  const mGreen = mat('gr', { color: 0x4f6b34, roughness: 1 });
  const mDark = mat('d', { color: 0x1c1e21, roughness: .9 });
  const mStep = mat('st', { color: 0x5e6064, roughness: .85 });
  const mLight = mat('l', { color: 0xffffff, emissive: 0xfff3dc, emissiveIntensity: 0, roughness: .4 }); night.push(mLight);
  const add = (geo, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
  const box = (w, h, d, m, x, y, z, ry = 0) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z, ry);
  // 선분 a→b 위에 두께 t, 높이 y0~y1 판
  const slab = (a, b, y0, y1, t, m, off = 0, N = null) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz); if (L < .05) return; const nx = N ? N[0] : dz / L, nz = N ? N[1] : -dx / L;
    return box(L, y1 - y0, t, m, (a[0] + b[0]) / 2 + nx * off, G0 + (y0 + y1) / 2, (a[1] + b[1]) / 2 + nz * off, Math.atan2(-dz, dx)); };
  const clean = P => { const Q = []; for (let i = 0; i < P.length; i++) { const a = P[(i + P.length - 1) % P.length], b = P[i], c = P[(i + 1) % P.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .3) continue; const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(cr) < .25 * Math.hypot(b[0] - a[0], b[1] - a[1])) continue; Q.push(b); } return Q; };
  const inset = (P, d) => { const s = fkPolyOrient(P), n = P.length, L = [];
    for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l, nx = -tz * s, nz = tx * s; L.push([a[0] + nx * d, a[1] + nz * d, tx, tz]); }
    return L.map((l, i) => { const p = L[(i + n - 1) % n]; const den = p[2] * l[3] - p[3] * l[2]; if (Math.abs(den) < 1e-6) return [l[0], l[1]]; const t = ((l[0] - p[0]) * l[3] - (l[1] - p[1]) * l[2]) / den; return [p[0] + p[2] * t, p[1] + p[3] * t]; }); };
  const flat = (P, y, m, th = 0) => { const sh = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))); const g = th ? new THREE.ExtrudeGeometry(sh, { depth: th, bevelEnabled: false }) : new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); return add(g, m, 0, G0 + y, 0); };
  const outN = (P, i) => { const s = fkPolyOrient(P), a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l; return [tz * s, -tx * s, tx, tz, l]; };
  // 3D 글자 (캔버스 → 윤곽 압출)
  const JF = '"Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif';
  const txt3 = (text, col, h, x, y, z, nx, nz, o = {}) => { const fpx = 120, c = document.createElement('canvas'), g = c.getContext('2d'); const font = `${o.w || 800} ${fpx}px ${o.font || JF}`; g.font = font;
    c.width = Math.ceil(g.measureText(text).width) + 30; c.height = Math.ceil(fpx * 1.3); g.font = font; g.fillStyle = col; g.textBaseline = 'middle'; g.fillText(text, 15, c.height / 2);
    const m = logo3D(c, { h: h * 1.3, depth: o.d || .05, res: o.res || 90, dayEI: o.dayEI ?? .15, side: o.side }); if (!m) return null; if (o.maxW && m.userData.w > o.maxW) m.scale.setScalar(o.maxW / m.userData.w);
    return mountLogo(m, x, G0 + y, z, nx, nz); };
  // 입구 번호 노란 배지 (西13 등)
  const badge = (no, x, y, z, nx, nz) => { box(.62, .5, .04, mat('yb', { color: 0xf3c614, roughness: .5 }), x - nx * .01, G0 + y, z - nz * .01, Math.atan2(nx, nz)); txt3('西' + no, '#222', .2, x + nx * .03, y + .06, z + nz * .03, nx, nz, { d: .02, res: 60 }); txt3('West ' + no, '#222', .08, x + nx * .03, y - .15, z + nz * .03, nx, nz, { d: .015, res: 50, w: 700 }); };
  const subImg = new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = FSUB_LOGO; });
  const subLogo = (h, x, y, z, nx, nz, tint) => subImg.then(im => { if (!im) return; const m = logo3D(im, { h, depth: .04, tint, dayEI: .2 }); mountLogo(m, x, G0 + y, z, nx, nz); });
  // 출입구 사인 띠: [시영지하철 로고] 地下鉄 博多駅 Subway Hakata Station [西NN]
  const entranceBand = (a0, b0, y, no, onx, onz) => { let a = a0, b = b0; if ((b[0] - a[0]) * onz - (b[1] - a[1]) * onx < 0) { a = b0; b = a0; } const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), tx = dx / L, tz = dz / L, nx = -tz, nz = tx; // a→b: 바깥에서 볼 때 왼→오
    slab(a, b, y - .32, y + .32, .12, mat('band', { color: 0xfbfbf9, roughness: .5, emissive: 0xffffff, emissiveIntensity: 0 }), -.06, [nx, nz]); if (!night.includes(M.band)) night.push(M.band);
    const cx = (a[0] + b[0]) / 2 + nx * .02, cz = (a[1] + b[1]) / 2 + nz * .02;
    const ww = Math.min(L - .5, 3.6); subLogo(.3, cx - tx * ww * .44, y, cz - tz * ww * .44, nx, nz, '#e8601c');
    txt3('地下鉄 博多駅', '#1a1a1a', .2, cx - tx * ww * .08, y + .06, cz - tz * ww * .08, nx, nz, { maxW: ww * .5, d: .02 });
    txt3('Subway Hakata Station', '#1a1a1a', .085, cx - tx * ww * .08, y - .17, cz - tz * ww * .08, nx, nz, { maxW: ww * .5, d: .015, w: 600 });
    badge(no, cx + tx * ww * .4, y, cz + tz * ww * .4, nx, nz); };
  // 계단(입구에서 지하로): 입구 변 중점에서 안쪽으로 내려감
  const stairsDown = (P, ei, w, len) => { const [nx, nz, tx, tz] = outN(P, ei), a = P[ei], b = P[(ei + 1) % P.length], cx = (a[0] + b[0]) / 2 - nx * .6, cz = (a[1] + b[1]) / 2 - nz * .6, n = 14;
    { const ry = Math.atan2(nx, nz); box(w, .02, len, mDark, cx - nx * len / 2, G0 + .262, cz - nz * len / 2, ry); // 지하로 내려가는 계단실(어두운 바닥)
      for (let k = 0; k < n; k++) { const t = len * (1 - Math.pow(1 - k / n, 1.6)); box(w, .012, .05, mStep, cx - nx * t, G0 + .275, cz - nz * t, ry); } // 단 코(멀어질수록 촘촘 → 내려가는 원근)
      for (const sd of [-1, 1]) { const ox = tx * sd * (w / 2 - .08), oz = tz * sd * (w / 2 - .08); box(.05, .05, len, mSilver, cx - nx * len / 2 + ox, G0 + 1.1, cz - nz * len / 2 + oz, ry); box(.05, .85, .05, mSilver, cx + ox, G0 + .67, cz + oz, ry); } } // 난간
    for (let k = 0; k < n; k++) { const t = (k + .5) / n * len, y = -(k + 1) * len / n * .55; box(w, .18, len / n + .02, mStep, cx - nx * t, G0 + y + .09, cz - nz * t, Math.atan2(nx, nz)); }
    box(w + .3, 3.2, .1, mDark, cx - nx * (len + .3), G0 - len * .55 + .2, cz - nz * (len + .3), Math.atan2(nx, nz)); // 계단 끝 어두운 지하
    box(w, .06, len, mDark, cx - nx * len / 2, G0 + .04 - 2.9, cz - nz * len / 2, Math.atan2(nx, nz)); };
  // ── 유리 파빌리온: 둘레 유리벽 + 은색 멀리언, 지붕 둘레 경사 유리 + 콘크리트 화단 턱 + 잔디(녹화)
  const glassPav = (P0, h, o = {}) => { const P = clean(P0), s = fkPolyOrient(P);
    flat(P, 0, mConc, .25);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], [nx, nz, tx, tz, L] = outN(P, i);
      const open = o.open === i; const yTop = h - .75;
      const N = [nx, nz];
      if (!open) { slab(a, b, .25, yTop, .03, mGlass, 0, N); const n = Math.max(1, Math.round(L / 1.5)); for (let k = 0; k <= n; k++) { const t = k / n * L; box(.07, yTop - .25, .09, mSilver, a[0] + tx * t, G0 + (yTop + .25) / 2, a[1] + tz * t, Math.atan2(nx, nz)); }
        slab(a, b, .25, .32, .1, mSilver, 0, N); }
      slab(a, b, yTop, h - .45, .14, mSilver, 0, N); // 지붕 테두리(은색 프레임)
      if (open) { // 개구부: 흰 헤더 사인 + 측면 기둥 + 계단
        if (o.no) entranceBand([a[0] + nx * .08, a[1] + nz * .08], [b[0] + nx * .08, b[1] + nz * .08], yTop - .4, o.no, nx, nz);
        stairsDown(P, i, Math.min(L - .8, 2.6), Math.min(8, o.depth || 6)); }
    }
    const minE = Math.min(...P.map((a, i) => { const b = P[(i + 1) % P.length]; return Math.hypot(b[0] - a[0], b[1] - a[1]); }));
    const gi = Math.min(1.3, minE * .3);
    if (o.green !== false && minE > 2.6) { const P1 = inset(P, gi), P2 = inset(P, gi + .22);
      // 둘레 경사 유리(바깥 낮고 안쪽 높게)
      const rp = [], ri = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], c = P1[(i + 1) % P.length], d = P1[i]; const v0 = rp.length / 3; rp.push(a[0], G0 + h - .45, a[1], b[0], G0 + h - .45, b[1], c[0], G0 + h, c[1], d[0], G0 + h, d[1]); ri.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3); }
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(ri); rg.computeVertexNormals(); add(rg, mRoofGl, 0, 0, 0);
      for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], c = P1[(i + 1) % P.length], d = P1[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 1.5));
        for (let k = 0; k <= n; k++) { const t = k / n; const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], q = [d[0] + (c[0] - d[0]) * t, d[1] + (c[1] - d[1]) * t]; const dl = Math.hypot(q[0] - p[0], q[1] - p[1]);
          const m = box(.05, .05, Math.hypot(dl, .45), mSilver, (p[0] + q[0]) / 2, G0 + h - .22, (p[1] + q[1]) / 2, Math.atan2(q[0] - p[0], q[1] - p[1])); m.rotateX(Math.atan2(.45, dl)); } }
      for (let i = 0; i < P1.length; i++) slab(P1[i], P1[(i + 1) % P1.length], h - .55, h + .12, .2, mConc, -.1, outN(P1, i)); // 화단 턱
      flat(P2, h - .1, mGreen);
      // 녹화 식재 질감: 낮은 덤불 덩어리
      const bb = new THREE.Box2(); P2.forEach(([x, z]) => bb.expandByPoint(new THREE.Vector2(x, z))); const R = rng(Math.round(P[0][0] * 7));
      const tufts = new THREE.IcosahedronGeometry(.28, 0); for (let k = 0; k < 60; k++) { const x = bb.min.x + R() * (bb.max.x - bb.min.x), z = bb.min.y + R() * (bb.max.y - bb.min.y); if (!pointInRing(x, z, P2)) continue; const t = add(tufts, mat('tf', { color: 0x5d7a3a, roughness: 1, flatShading: true }), x, G0 + h - .05, z); t.scale.set(1 + R(), .45, 1 + R()); }
    } else { flat(P, h - .45, mRoofGl, .1); flat(inset(P, .12), h - .3, mSilver); }
    // 내부 조명(야간)
    { let cx = 0, cz = 0; P.forEach(p => { cx += p[0]; cz += p[1]; }); cx /= P.length; cz /= P.length; box(1.2, .05, .3, mLight, cx, G0 + h - .8, cz); }
    collide(P, h);
  };
  // 충돌(차가 통과하지 않게)
  const collide = (P, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  // ── 흰 포털형 지하철 출입구(西13): 두꺼운 흰 측벽 + 평지붕 + 한쪽 유리 측창 + 정면 사인 띠 + 파란 지하철 사인 기둥
  const portal = (P0, h, ei, no, glassSide) => { const P = clean(P0); const [nx, nz, tx, tz, L] = outN(P, ei), A = P[ei], B = P[(ei + 1) % P.length];
    const sideA = (ei + P.length - 1) % P.length, sideB = (ei + 1) % P.length, back = (ei + 2) % P.length;
    flat(P, 0, mConc, .22); flat(P, h - .05, mWhite, .55);                                    // 바닥 단 + 지붕 슬래브
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], [enx, enz] = outN(P, i); slab(a, b, h - .05, h + .5, .12, mWhite, .1, [enx, enz]); } // 지붕 테두리 띠
    // 측벽: 한쪽은 흰 벽(지도 게시판), 반대쪽은 유리 패널 + 흰 테두리
    for (const si of [sideA, sideB]) { const a = P[si], b = P[(si + 1) % P.length];
      const [snx, snz, stx, stz, ll] = outN(P, si);
      if (si === glassSide) { slab(a, b, .22, h - .05, .04, mGlass, -.1, [snx, snz]); const n = Math.max(1, Math.round(ll / 1.1)); for (let k = 0; k <= n; k++) box(.09, h - .3, .32, mWhite, a[0] + stx * k * ll / n - snx * .1, G0 + h / 2, a[1] + stz * k * ll / n - snz * .1, Math.atan2(snx, snz)); }
      else slab(a, b, .22, h - .05, .55, mWhite, -.27, [snx, snz]); }
    { const [bnx, bnz] = outN(P, back); slab(P[back], P[(back + 1) % P.length], .22, h - .05, .55, mWhite, -.27, [bnx, bnz]); }
    // 정면 양쪽 흰 기둥(두꺼운 문틀)
    box(.7, h, .55, mWhite, A[0] + tx * .35 - nx * .27, G0 + h / 2, A[1] + tz * .35 - nz * .27, Math.atan2(nx, nz)); box(.7, h, .55, mWhite, B[0] - tx * .35 - nx * .27, G0 + h / 2, B[1] - tz * .35 - nz * .27, Math.atan2(nx, nz));
    entranceBand([B[0] - tx * .7 + nx * .02, B[1] - tz * .7 + nz * .02], [A[0] + tx * .7 + nx * .02, A[1] + tz * .7 + nz * .02], h - .45, no, nx, nz);
    stairsDown(P, ei, L - 1.6, 8);
    // 파란 '地下鉄 Subway' 사인 기둥: 정면 왼쪽 모서리 앞 (사진: 흰 기둥 + 파란 패널, 상단 시영지하철 마크)
    const lx = B[0] + nx * .6 + tx * .2, lz = B[1] + nz * .6 + tz * .2; box(.18, 5.2, .18, mWhite, lx, G0 + 2.6, lz);
    const pm = mat('pb', { color: 0x1d5fae, roughness: .45, emissive: 0x1d5fae, emissiveIntensity: 0 }); night.push(pm);
    for (const sgn of [1, -1]) { const ox = nx * .12 * sgn, oz = nz * .12 * sgn; box(.95, 1.45, .06, pm, lx + ox + tx * .5, G0 + 4.3, lz + oz + tz * .5, Math.atan2(nx, nz));
      box(.95, .45, .065, mWhite, lx + ox + tx * .5, G0 + 4.78, lz + oz + tz * .5, Math.atan2(nx, nz));
      const fx = nx * sgn, fz = nz * sgn, px = lx + ox * 1.3 + tx * .5, pz = lz + oz * 1.3 + tz * .5;
      subLogo(.32, px, 4.78, pz, fx, fz, '#1d5fae'); txt3('地下鉄', '#ffffff', .26, px, 4.32, pz, fx, fz, { d: .02, res: 70 }); txt3('Subway', '#ffffff', .13, px, 3.92, pz, fx, fz, { d: .015, res: 60, w: 700 }); }
    collide(P, h);
  };
  // ── 캐노피(택시·버스 승강장, 보행 통로): 흰 평지붕 + 천창 띠 + 가는 흰 원기둥
  const canopy = (P0, h, o = {}) => { const P = clean(P0);
    flat(P, h - .32, mWhite, .32);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], [nx, nz, tx, tz, L] = outN(P, i); slab(a, b, h - .5, h, .06, mWhite, .03, [nx, nz]); // 처마 띠
      if (L > 6) { const mx = (a[0] + b[0]) / 2 - nx * 1.1, mz = (a[1] + b[1]) / 2 - nz * 1.1; if (pointInRing(mx, mz, P)) slab([a[0] + tx * .8 - nx * 1.1, a[1] + tz * .8 - nz * 1.1], [b[0] - tx * .8 - nx * 1.1, b[1] - tz * .8 - nz * 1.1], h + .005, h + .06, .9, mRoofGl, 0, [nx, nz]); } } // 천창 띠
    const cols = [], col = new THREE.CylinderGeometry(.16, .16, h - .32, 10);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], [nx, nz, tx, tz, L] = outN(P, i); if (L < 4) continue;
      const n = Math.max(1, Math.round(L / (o.pitch || 7.2))); for (let k = 0; k <= n; k++) { const t = Math.min(L - .9, Math.max(.9, k / n * L)); const x = a[0] + tx * t - nx * .7, z = a[1] + tz * t - nz * .7;
        if (!pointInRing(x, z, P) || cols.some(([u, w]) => Math.hypot(u - x, w - z) < 3.6)) continue; cols.push([x, z]); add(col, mWhite, x, G0 + (h - .32) / 2, z); } }
    // 하부 조명
    for (const [x, z] of cols) box(.5, .04, .5, mLight, x, G0 + h - .34, z);
    return cols; };
  // 승강장 안내판(남색, 캐노피 아래 매달림): 큰 문자 + 행선지
  const stopBoard = (x, z, nx, nz, letter, line, h) => { const ry = Math.atan2(nx, nz), y = h - .75; const bm = mat('nb', { color: 0x1f2c45, roughness: .5, emissive: 0x1f2c45, emissiveIntensity: 0 }); night.push(bm);
    box(4.6, .6, .1, bm, x, G0 + y, z, ry); const tx = nz, tz = -nx; // 바깥에서 볼 때 오른쪽 = (nz,-nx)
    for (const s of [1, -1]) { const fx = nx * s, fz = nz * s, rx = tx * s, rz = tz * s, px = x + fx * .06, pz = z + fz * .06;
      box(.48, .48, .02, mWhite, px - rx * 1.95, G0 + y, pz - rz * 1.95, Math.atan2(fx, fz)); txt3(letter, '#1f2c45', .36, px - rx * 1.95 + fx * .015, y + .02, pz - rz * 1.95 + fz * .015, fx, fz, { d: .02, res: 60 });
      txt3(line, '#ffffff', .2, px + rx * .3, y, pz + rz * .3, fx, fz, { d: .02, maxW: 3.4 }); }
    box(.05, .5, .05, mSilver, x + tz * 1.6, G0 + y + .55, z - tx * 1.6); box(.05, .5, .05, mSilver, x - tz * 1.6, G0 + y + .55, z + tx * 1.6); };
  // 버스 정류장 표지 기둥 (니시테츠: 둥근 머리판)
  const busPole = (x, z, nx, nz, letter) => { box(.1, 2.6, .1, mSilver, x, G0 + 1.3, z); const r = new THREE.CylinderGeometry(.34, .34, .05, 24); r.rotateX(Math.PI / 2);
    const pm = mat('bp', { color: 0xc8102e, roughness: .5 }); add(r, pm, x, G0 + 2.75, z, Math.atan2(nx, nz)); for (const s of [1, -1]) txt3(letter, '#ffffff', .34, x + nx * .03 * s, 2.77, z + nz * .03 * s, nx * s, nz * s, { d: .015, res: 60 });
    box(.5, .7, .04, mWhite, x, G0 + 1.85, z, Math.atan2(nx, nz)); };
  // 벤치
  const bench = (x, z, ry, L = 2.4) => { box(L, .08, .5, mat('wd', { color: 0x9a7a55, roughness: .8 }), x, G0 + .45, z, ry); box(.08, .45, .45, mSilver, x - Math.cos(ry) * L * .4, G0 + .22, z + Math.sin(ry) * L * .4, ry); box(.08, .45, .45, mSilver, x + Math.cos(ry) * L * .4, G0 + .22, z - Math.sin(ry) * L * .4, ry); };

  // ===== 배치 (OSM 폴리곤, 높이 = PLATEAU 최고점 − 지반 1.5m) =====
  // 북쪽 보행 캐노피 (OSM 826416678 roof, PLATEAU bldg_7aaf5144 최고 5.2m → 3.7m)
  canopy([[-1178.8, -58.7], [-1179.1, -55.6], [-1215.4, -57.4], [-1221.2, -62.5], [-1220.5, -83.0], [-1222.7, -83.1], [-1222.6, -86.6], [-1217.9, -86.4], [-1218.6, -65.6], [-1214.2, -60.7]], 3.7);
  // 택시 승강장·버스 A 캐노피 (OSM 737000018 roof, PLATEAU bldg_19ff4d7a 5.3m → 3.8m)
  canopy([[-1216.5, -129.4], [-1220.3, -129.1], [-1220.0, -134.8], [-1160.1, -132.3], [-1158.5, -164.6], [-1156.1, -164.5], [-1157.4, -123.5], [-1160.5, -123.6], [-1160.5, -126.7], [-1213.4, -129.3], [-1213.4, -126.0], [-1214.9, -97.5], [-1217.9, -97.7]], 3.8);
  // 버스 B·C 캐노피 (OSM 826402971 roof)
  canopy([[-1150.3, -251.6], [-1152.2, -251.6], [-1150.9, -279.5], [-1149.0, -279.4]], 3.6, { pitch: 6 });
  // 지하철 출입구 (railway=subway_entrance 노드 쪽 변이 개구부)
  glassPav([[-1179.5, -41.9], [-1184.8, -42.1], [-1184.7, -44.7], [-1179.4, -44.5]], 5.0, { open: 1, no: '04', depth: 4 });          // 西04 (PLATEAU b3f0e5c5 6.5m)
  glassPav([[-1214.5, -86.4], [-1222.6, -86.6], [-1222.2, -95.6], [-1214.4, -95.6]], 3.8, { open: 1, no: '01' });                     // 西01 (PLATEAU 385dbc1c 5.3m)
  glassPav([[-1217.7, -74.3], [-1220.9, -74.3], [-1220.9, -85.8], [-1217.7, -85.8]], 4.1, { open: 0, no: '02' });                     // 西02 (PLATEAU 68d032ca, 노드 북측)
  glassPav([[-1164.5, -94.3], [-1167.8, -94.3], [-1167.8, -105.7], [-1164.4, -105.7]], 3.2, { open: 0, no: '07' });                  // 西07 (PLATEAU 3f6ee7c1 4.6m)
  glassPav([[-1156.4, -106.2], [-1159.1, -106.2], [-1159.1, -114.8], [-1156.4, -114.8]], 3.2, { open: 0, no: '09' });                // 西09 (PLATEAU 0f41bd4a 4.7m)
  glassPav([[-1171.3, -133.0], [-1200.3, -134.5], [-1200.0, -140.2], [-1171.3, -139.0]], 4.4, { open: 1, no: '10', depth: 8 });      // 西10 (PLATEAU 576bfdfb 6.1m)
  portal([[-1164.5, -165.8], [-1164.0, -177.5], [-1158.9, -177.2], [-1159.3, -165.6]], 3.7, 1, '13', 0);                             // 西13 흰 포털 (사진), 남향
  glassPav([[-1167.8, -216.5], [-1167.1, -235.4], [-1157.5, -235.1], [-1158.1, -216.1]], 4.4, { open: 1, no: '17', depth: 8 });      // 西17 (PLATEAU 756c846d 5.9m)
  // 博多駅地下駐輪場 출입구 (OSM 209363499 + 노드 amenity=bicycle_parking 710대, PLATEAU d1b88553 6.0m)
  glassPav([[-1167.7, -241.9], [-1167.0, -256.5], [-1156.8, -256.0], [-1157.5, -241.4]], 4.5, { green: true });
  { const pm = mat('bk', { color: 0x4a4f55, roughness: .6 }); const x = -1155.0, z = -243.5; box(.55, 2.3, .3, pm, x, G0 + 1.15, z, Math.PI / 2);
    for (const s of [1, -1]) { txt3('🚲', '#ffffff', .32, x + .17 * s, 1.95, z, s, 0, { d: .015, res: 60 }); txt3('駐輪場', '#ffffff', .12, x + .17 * s, 1.5, z, s, 0, { d: .012, res: 60 }); txt3('P', '#ffffff', .2, x + .17 * s, 1.15, z, s, 0, { d: .012, res: 50 }); } }
  // 용도 미확인 소형 구조물: 형태·높이만 PLATEAU/OSM대로, 같은 광장 디자인(유리+녹화)으로
  glassPav([[-1171.9, -56.9], [-1172.0, -52.2], [-1177.5, -52.3], [-1177.4, -57.0]], 4.5);                                           // OSM 333961824
  glassPav([[-1185.1, -69.4], [-1195.8, -69.8], [-1195.6, -75.8], [-1184.9, -75.4]], 4.6);                                           // OSM 826415754
  glassPav([[-1159.5, -160.2], [-1164.3, -160.2], [-1164.3, -165.3], [-1159.5, -165.3]], 4.2, { green: false });                    // OSM 826415214 (西13 뒤 유리 박스)
  glassPav([[-1178.6, -181.7], [-1178.2, -190.6], [-1175.2, -190.5], [-1175.0, -194.1], [-1169.9, -193.9], [-1170.1, -190.3], [-1167.9, -190.2], [-1168.1, -186.3], [-1169.9, -186.4], [-1170.2, -181.4]], 4.3, { green: false }); // OSM 209363498
  glassPav([[-1200.7, -259.0], [-1201.1, -251.2], [-1208.8, -251.6], [-1208.4, -259.4]], 4.6);                                       // OSM 826415213
  // 승강장 표지
  stopBoard(-1156.9, -146, 1, 0, 'A', '博多駅前 A のりば', 3.8); busPole(-1155.3, -153.2, 1, 0, 'A'); bench(-1157.6, -150, Math.PI / 2); bench(-1157.6, -156, Math.PI / 2);
  stopBoard(-1150.6, -258, 1, 0, 'B', '博多駅前 B のりば', 3.6); stopBoard(-1150.2, -272, 1, 0, 'C', '博多駅前 C のりば', 3.6); busPole(-1148.6, -255, 1, 0, 'B'); busPole(-1148.4, -270, 1, 0, 'C');
  // 택시 승강장 (OSM amenity=taxi 노드 −1193,−130): 캐노피 아래 표지
  { const bm = mat('tx', { color: 0x14325c, roughness: .5, emissive: 0x14325c, emissiveIntensity: 0 }); night.push(bm); box(3.2, .55, .1, bm, -1193, G0 + 3.1, -132.2, 0);
    for (const s of [1, -1]) { txt3('タクシーのりば', '#ffffff', .2, -1193.4, 3.13, -132.2 + .06 * s, 0, s, { d: .02, maxW: 2.2 }); txt3('TAXI', '#f3c614', .2, -1193 + (s > 0 ? 1.2 : -1.2), 3.11, -132.2 + .06 * s, 0, s, { d: .02 }); } }
  // ── 博多駅前警部交番 (OSM 209363501 amenity=police, PLATEAU ca23b431 6.1m → 4.6m): 짙은 회색 패널 박스, 북면 유리 + 처마, ★POLICE
  { const P = clean([[-1187.8, -241.7], [-1186.8, -257.1], [-1184.9, -257.0], [-1184.8, -258.4], [-1174.2, -257.8], [-1174.3, -256.4], [-1170.9, -256.2], [-1171.2, -249.6], [-1171.9, -249.6], [-1172.3, -241.9], [-1172.9, -241.9], [-1173.0, -240.9]]);
    const mP = mat('kp', { color: 0x575b60, roughness: .55, metalness: .25 }), mJ = mat('kj', { color: 0x3f4246, roughness: .7 }), h = 4.6;
    flat(P, 0, mConc, .12); flat(P, h, mP, .1);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], [nx, nz, tx, tz, L] = outN(P, i);
      const north = nz > .8 && L > 8; // 광장 쪽 정면
      const N = [nx, nz];
      if (north) { const pt = f => [a[0] + tx * L * f, a[1] + tz * L * f]; // 사진(kb1): 서측 62% 유리 전면 + 흰 처마, 벽돌 기둥, 동측은 짙은 패널(게시창)
        slab(a, b, 3.1, h + .1, .3, mP, -.15, N); slab(a, pt(.62), .12, 3.1, .05, mGlass, -.6, N); slab(pt(.62), b, .12, 3.1, .12, mP, -.06, N); slab(a, pt(.66), 3.0, 3.22, 2.0, mWhite, .55, N);
        slab(a, b, .12, 3.0, .1, mat('ki', { color: 0x3a3d40, roughness: .9 }), -2.4, N); // 실내 안쪽 벽
        box(1.1, .8, .05, mat('pst', { color: 0x7fb0d8, roughness: .5, emissive: 0x7fb0d8, emissiveIntensity: .15 }), a[0] + tx * L * .8 + nx * .01, G0 + 1.6, a[1] + tz * L * .8 + nz * .01, Math.atan2(nx, nz)); // 게시창
        const n = Math.round(L * .62 / 1.6); for (let k = 0; k <= n; k++) box(.1, 2.95, .14, mSilver, a[0] + tx * L * .62 * k / n - nx * .6, G0 + 1.55, a[1] + tz * L * .62 * k / n - nz * .6, Math.atan2(nx, nz));
        // 벽돌 무늬 기둥(사진)
        const bx = a[0] + tx * L * .62, bz = a[1] + tz * L * .62; box(1.0, 2.95, .4, mat('br', { color: 0x8a4b38, roughness: .9 }), bx + nx * .2, G0 + 1.55, bz + nz * .2, Math.atan2(nx, nz));
        txt3('★ POLICE', '#ffffff', .42, a[0] + tx * L * .72 + nx * .01, 3.95, a[1] + tz * L * .72 + nz * .01, nx, nz, { d: .06, res: 80, w: 700, font: '"Helvetica Neue",Arial,sans-serif' });
        txt3('博多駅前警部交番', '#ffffff', .2, a[0] + tx * L * .3 + nx * .32, 3.55, a[1] + tz * L * .3 + nz * .32, nx, nz, { d: .02 });
        // 경광등(빨간 구형 램프)
        const lm = mat('rl', { color: 0xd01010, emissive: 0xff2010, emissiveIntensity: .6 }); add(new THREE.SphereGeometry(.12, 12, 8), lm, a[0] + tx * L * .58 + nx * .45, G0 + 2.85, a[1] + tz * L * .58 + nz * .45);
      } else { slab(a, b, .12, h, .1, mP, -.05, N); for (let y = 1.2; y < h; y += 1.15) slab(a, b, y - .015, y + .015, .02, mJ, .01, N); // 패널 줄눈
        if (nx > .8 && L > 8) txt3('★ POLICE', '#ffffff', .5, (a[0] + b[0]) / 2 + nx * .01, 3.75, (a[1] + b[1]) / 2 + nz * .01, nx, nz, { d: .06, res: 80, w: 700, font: '"Helvetica Neue",Arial,sans-serif' });
        if (L > 6) { const n = Math.floor(L * .4 / .12); for (let k = 0; k < 8; k++) slab([a[0] + tx * L * .55, a[1] + tz * L * .55], [a[0] + tx * L * .85, a[1] + tz * L * .85], 3.3 + k * .1, 3.33 + k * .1, .06, mJ, .06, N); } } // 루버
    }
    collide(P, h); }
  grp.traverse(o => { if (o.isMesh) o.matrixAutoUpdate = true; });
  scene.add(grp); world.heroNight = (world.heroNight || []).concat(night); world.plaza = grp;
  console.log('hakata plaza', grp.children.length);
}
// ------------------------------------------------------------ 西日本シティビル (2026-03-31 준공, 2026-07-21 개업) — 博多駅前3-1-1, 舊 西日本シティ銀行 본점 자리
//  출처: 西日本シティ銀行·福岡地所 준공 보도자료(2026-04-03, 福岡市 게재) — 지상 14층·지하 4층, 높이 59.7m(지반면 기준), 건축면적 5,084.63㎡
//        외장: 3XN Architects — 타일과 유리를 교차한 톱니(鋸歯)형 파사드, 9층에 수평으로 깊게 파인 띠로 매스 분절, 저층부 모서리를 들어올림 (日経クロステック, design.co.kr)
//        외곽: OSM way 719950083 (2026-08-03 갱신, 면적 ≈5,180㎡로 건축면적과 일치)
//        사진 대조: fukuoka-leapup 2026-08-08 기사 사진(KITTE 쪽에서 본 외관, 明治公園 쪽 외관) — 둥근 모서리, 모래색 타일 핀 + 청색 유리 세로 띠, 9층 연속 유리 띠가 모서리에서 휘어 오름
//        저층부: 공식 이미지(Plaza A / Route 59 Plaza D) — 목재 루버 처마 + 금색 테두리, 식물로 덮인 원기둥 열주, 안쪽 유리 상점 전면
//  OSM 노드: Shake Shack(−1104.3,−300.9), Blue Bottle Coffee(−1106.7,−286.4) — 1층 상업존 5점포 중 2곳
const NCB_FOOT = [[-1053.4, -304.0], [-1057.7, -213.6], [-1110.1, -216.1], [-1115.6, -222.1], [-1111.3, -303.2], [-1107.6, -306.8]];
function ncbRoundPoly(P, R, seg = 8) { // 각 꼭짓점을 반지름 R 원호로
  const out = [], n = P.length;
  for (let i = 0; i < n; i++) { const p = P[(i + n - 1) % n], c = P[i], q = P[(i + 1) % n];
    const a = [p[0] - c[0], p[1] - c[1]], b = [q[0] - c[0], q[1] - c[1]], la = Math.hypot(...a), lb = Math.hypot(...b); a[0] /= la; a[1] /= la; b[0] /= lb; b[1] /= lb;
    const th = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))); const r = Math.min(R, Math.tan(th / 2) * Math.min(la, lb) * .45); const t = r / Math.tan(th / 2);
    const s0 = [c[0] + a[0] * t, c[1] + a[1] * t], s1 = [c[0] + b[0] * t, c[1] + b[1] * t]; const bis = [a[0] + b[0], a[1] + b[1]], bl = Math.hypot(...bis); const d = r / Math.sin(th / 2);
    const o = [c[0] + bis[0] / bl * d, c[1] + bis[1] / bl * d]; let a0 = Math.atan2(s0[1] - o[1], s0[0] - o[0]), a1 = Math.atan2(s1[1] - o[1], s1[0] - o[0]); let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= seg; k++) { const an = a0 + da * k / seg; out.push([o[0] + Math.cos(an) * r, o[1] + Math.sin(an) * r, k === 0 || k === seg ? 0 : 1]); } }
  return out; }
function buildNCBBldg() {
  const grp = new THREE.Group(); grp.name = 'NCB_BLDG'; const G0 = groundY; const night = [];
  const lineX = (p1, p2, p3, p4) => { const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]); const t = ((p1[0] - p3[0]) * (p3[1] - p4[1]) - (p1[1] - p3[1]) * (p3[0] - p4[0])) / d; return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])]; };
  const F = NCB_FOOT; // 모따기 두 곳을 원래 직교 모서리로 복원한 뒤 둥글림
  const Q = [F[0], F[1], lineX(F[1], F[2], F[3], F[4]), lineX(F[3], F[4], F[5], F[0])];
  const RR = 12; // 모서리 반지름: 사진 추정(파사드 핀 약 8~9개가 곡면에 걸림 ≈ 곡면 길이 18~19m → R≈12m)
  const P = ncbRoundPoly(Q, RR, 10).map(p => [p[0], p[1]]);
  const sgn = fkPolyOrient(P);
  const H = 59.7, POD = 11.0, B0 = 35.0, BH = 3.6, RISE = 3.0;
  const mTile = new THREE.MeshStandardMaterial({ color: 0xd3c09f, roughness: .62, metalness: .12, side: THREE.DoubleSide });
  const mTileS = new THREE.MeshStandardMaterial({ color: 0xb8a481, roughness: .7, metalness: .1, side: THREE.DoubleSide });
  const mGlass = new THREE.MeshStandardMaterial({ color: 0x3d6386, roughness: .06, metalness: .7, envMapIntensity: 1.3, emissive: 0xffe4b8, emissiveIntensity: 0, side: THREE.DoubleSide }); night.push(mGlass);
  const mBand = new THREE.MeshStandardMaterial({ color: 0x23404f, roughness: .05, metalness: .75, emissive: 0xfff0d8, emissiveIntensity: 0, side: THREE.DoubleSide }); night.push(mBand);
  const mGold = new THREE.MeshStandardMaterial({ color: 0xc9a35e, roughness: .32, metalness: .85, side: THREE.DoubleSide });
  const mWood = new THREE.MeshStandardMaterial({ color: 0xb27a47, roughness: .7, side: THREE.DoubleSide });
  const mShop = new THREE.MeshStandardMaterial({ color: 0x3e474a, roughness: .08, metalness: .2, emissive: 0xffd09a, emissiveIntensity: .32, side: THREE.DoubleSide }); night.push(mShop);
  const mGreen = new THREE.MeshStandardMaterial({ color: 0x4b6a33, roughness: 1, flatShading: true }), mGreen2 = new THREE.MeshStandardMaterial({ color: 0x3a5a2a, roughness: 1, flatShading: true });
  const mFlowerP = new THREE.MeshStandardMaterial({ color: 0xd9748f, roughness: .9 }), mFlowerW = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: .9 });
  const mDark = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: .9 });
  const A = { tile: [], tileS: [], glass: [], band: [], gold: [], shop: [] };
  const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  // 둘레를 3.0m 모듈로 나눔 (곡면도 같은 피치)
  const per = []; let L = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); per.push([a, b, l, L]); L += l; }
  const at = s => { s = ((s % L) + L) % L; for (const [a, b, l, s0] of per) if (s <= s0 + l) { const t = (s - s0) / (l || 1), tx = (b[0] - a[0]) / (l || 1), tz = (b[1] - a[1]) / (l || 1); return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, nx: tz * sgn, nz: -tx * sgn }; } return at(0); };
  // 모서리(곡면 중앙) 위치: 9층 띠가 모서리에서 휘어 오름
  const cornerS = []; { let acc = 0; for (let i = 0; i < P.length; i++) { if (i % 11 === 5) cornerS.push(acc); acc += per[i][2]; } } // 원호 11점 중 가운데
  const rise = s => { let d = 1e9; for (const c of cornerS) { const dd = Math.min(Math.abs(s - c), L - Math.abs(s - c)); d = Math.min(d, dd); } const k = Math.max(0, 1 - d / 26); return RISE * k * k * (3 - 2 * k); };
  const MOD = 3.0, NM = Math.round(L / MOD), md = L / NM; let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < NM; k++) { const s0 = k * md, s1 = s0 + md, sm = s0 + md * .55; const p0 = at(s0), p2 = at(s1), pm = at(sm);
    const apex = [pm.x + pm.nx * .55, pm.z + pm.nz * .55]; // 톱니 꼭지점(바깥으로 0.55m)
    const yb = B0 + rise(s0 + md / 2), yt = yb + BH;
    const V = (p, y) => [p[0], G0 + y, p[1]], P0 = [p0.x, p0.z], P2 = [p2.x, p2.z];
    // 하부 몸체 (POD → yb): 유리 띠의 아래 끝이 모듈마다 다름(노렌 모티프, 사진의 들쭉날쭉한 유리 하단)
    const gLow = POD + 1.0 + [0, 0, 0, 4, 4, 8][Math.floor(rnd() * 6)];
    quad(A.tile, V(P0, POD), V(apex, POD), V(apex, yb), V(P0, yb));
    quad(A.tileS, V(apex, POD), V(P2, POD), V(P2, gLow), V(apex, gLow));
    quad(A.glass, V(apex, gLow), V(P2, gLow), V(P2, yb), V(apex, yb));
    // 상부 몸체 (yt → H): 유리 띠의 위 끝도 모듈마다 다름
    const gHigh = H - 1.2 - [0, 0, 0, 4][Math.floor(rnd() * 4)];
    quad(A.tile, V(P0, yt), V(apex, yt), V(apex, H), V(P0, H));
    quad(A.glass, V(apex, yt), V(P2, yt), V(P2, gHigh), V(apex, gHigh));
    quad(A.tileS, V(apex, gHigh), V(P2, gHigh), V(P2, H), V(apex, H));
    // 9층 띠: 1.4m 안으로 들어간 연속 유리 + 띠 상·하 금색 테두리
    const r0 = [p0.x - p0.nx * 1.4, p0.z - p0.nz * 1.4], r2 = [p2.x - p2.nx * 1.4, p2.z - p2.nz * 1.4];
    quad(A.band, V(r0, yb), V(r2, yb), V(r2, yt), V(r0, yt));
    quad(A.gold, V(P0, yb), V(P2, yb), V(r2, yb), V(r0, yb)); quad(A.gold, V(r0, yt), V(r2, yt), V(P2, yt), V(P0, yt));
    quad(A.gold, V(P0, yb - .25), V(P2, yb - .25), V(P2, yb), V(P0, yb)); quad(A.gold, V(P0, yt), V(P2, yt), V(P2, yt + .2), V(P0, yt + .2));
    // 처마(저층부 지붕) 바깥 테두리: 금색 띠
    quad(A.gold, V(P0, POD - .9), V(P2, POD - .9), V(P2, POD), V(P0, POD));
  }
  const mk = (arr, m) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
  mk(A.tile, mTile); mk(A.tileS, mTileS); mk(A.glass, mGlass); mk(A.band, mBand); mk(A.gold, mGold);
  // 층 줄눈(유리 위 가로 멀리언)
  { const lp = []; for (let y = POD + 4; y < H - .5; y += 4.0) { if (y > B0 - .5 && y < B0 + BH + RISE + .5) continue; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; lp.push(a[0], G0 + y, a[1], b[0], G0 + y, b[1]); } }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); grp.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x5a5146, transparent: true, opacity: .55 }))); }
  // 지붕 + 파라펫(지붕 위 설비는 사진상 보이지 않음)
  const shp = Pp => new THREE.Shape(Pp.map(([x, z]) => new THREE.Vector2(x, -z)));
  { const g = new THREE.ShapeGeometry(shp(P)); g.rotateX(-Math.PI / 2); const r = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9c9890, roughness: .9 })); r.position.y = G0 + H - .3; grp.add(r); }
  // 저층부(0 → POD): 목재 루버 처마 + 4.5m 들어간 유리 상점 전면 + 식물 원기둥 열주
  const inset = (Pp, d) => Pp.map((p, i) => { const a = Pp[(i + Pp.length - 1) % Pp.length], b = Pp[(i + 1) % Pp.length]; let tx = b[0] - a[0], tz = b[1] - a[1]; const l = Math.hypot(tx, tz); tx /= l; tz /= l; return [p[0] - tz * sgn * d, p[1] + tx * sgn * d]; });
  const Pin = inset(P, 4.5);
  { const g = new THREE.ShapeGeometry(shp(P)); g.rotateX(-Math.PI / 2); const so = new THREE.Mesh(g, mWood); so.position.y = G0 + POD - .9; so.receiveShadow = true; grp.add(so); // 처마 밑면
    const sl = []; const bb = new THREE.Box2(); P.forEach(([x, z]) => bb.expandByPoint(new THREE.Vector2(x, z)));
    for (let x = bb.min.x; x < bb.max.x; x += .6) { let zs = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[0] - x) * (b[0] - x) < 0) zs.push(a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } zs.sort((u, v) => u - v);
      for (let j = 0; j + 1 < zs.length; j += 2) { const z0 = zs[j], z1 = zs[j + 1]; sl.push(x, G0 + POD - .95, z0, x + .25, G0 + POD - .95, z0, x + .25, G0 + POD - .95, z1, x, G0 + POD - .95, z0, x + .25, G0 + POD - .95, z1, x, G0 + POD - .95, z1); } }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(sl, 3)); lg.computeVertexNormals(); grp.add(new THREE.Mesh(lg, new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: .8, side: THREE.DoubleSide }))); // 루버 줄
    const sh = []; for (let i = 0; i < Pin.length; i++) { const a = Pin[i], b = Pin[(i + 1) % Pin.length]; quad(sh, [a[0], G0, a[1]], [b[0], G0, b[1]], [b[0], G0 + POD - .9, b[1]], [a[0], G0 + POD - .9, a[1]]); }
    mk(sh, mShop);
    const mu = []; let acc = 0; for (let i = 0; i < Pin.length; i++) { const a = Pin[i], b = Pin[(i + 1) % Pin.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); acc += l; if (acc < 2.8) continue; acc = 0; mu.push(a); }
    for (const p of mu) { const c = new THREE.Mesh(new THREE.BoxGeometry(.12, POD - .9, .12), mGold); c.position.set(p[0], G0 + (POD - .9) / 2, p[1]); grp.add(c); }
    for (const y of [5.4]) { const tr = []; for (let i = 0; i < Pin.length; i++) { const a = Pin[i], b = Pin[(i + 1) % Pin.length]; quad(tr, [a[0], G0 + y, a[1]], [b[0], G0 + y, b[1]], [b[0], G0 + y + .35, b[1]], [a[0], G0 + y + .35, a[1]]); } mk(tr, mDark); } // 2층 바닥 띠
    // 2층 녹화 벽면(사진: 2층 유리 앞 식재 띠)
    { const gw = []; const Pg = inset(P, 4.2); for (let i = 0; i < Pg.length; i++) { const a = Pg[i], b = Pg[(i + 1) % Pg.length]; quad(gw, [a[0], G0 + 5.75, a[1]], [b[0], G0 + 5.75, b[1]], [b[0], G0 + 6.6, b[1]], [a[0], G0 + 6.6, a[1]]); } mk(gw, mGreen); }
    // 열주: 둘레 1.6m 안쪽, 약 9m 간격 — 하부는 식물로 덮이고 상부는 금색 금속
    const col = new THREE.CylinderGeometry(.55, .55, 1, 16), tuft = new THREE.IcosahedronGeometry(.32, 0);
    let s = 4.5; while (s < L) { const p = at(s), x = p.x - p.nx * 1.6, z = p.z - p.nz * 1.6;
      const lo = new THREE.Mesh(col, mGreen); lo.scale.y = 6.2; lo.position.set(x, G0 + 3.1, z); grp.add(lo);
      for (let k = 0; k < 46; k++) { const an = k * 2.399, yy = .3 + (k * .127) % 5.8; const t = new THREE.Mesh(tuft, k % 9 === 0 ? mFlowerP : k % 13 === 0 ? mFlowerW : k % 2 ? mGreen : mGreen2); t.scale.setScalar(.45 + (k % 5) * .08); t.position.set(x + Math.cos(an) * .56, G0 + yy, z + Math.sin(an) * .56); grp.add(t); } // 식물·꽃(공식 이미지: 꽃이 섞인 녹화 기둥)
      const hi = new THREE.Mesh(col, mGold); hi.scale.y = POD - .9 - 6.2; hi.position.set(x, G0 + 6.2 + hi.scale.y / 2, z); grp.add(hi);
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, .5, 16), mGold); pl.position.set(x, G0 + .25, z); grp.add(pl); // 식재 벤치 받침
      s += 9; } }
  // 1층 점포 간판 (OSM 노드 위치에서 가장 가까운 상점 유리면에 입체 글자)
  const nearIn = (x, z) => { let best = null, bd = 1e9; for (let i = 0; i < Pin.length; i++) { const a = Pin[i], b = Pin[(i + 1) % Pin.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = Math.max(0, Math.min(1, t)); const px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - x, pz - z); if (d < bd) { bd = d; const l = Math.sqrt(l2); best = { x: px, z: pz, nx: dz / l * sgn, nz: -dx / l * sgn }; } } return best; };
  const sign3 = (text, col, h, x, z, y, font) => { const p = nearIn(x, z); if (!p) return; const c = document.createElement('canvas'), g = c.getContext('2d'), f = `800 120px ${font}`; g.font = f; c.width = Math.ceil(g.measureText(text).width) + 30; c.height = 156; g.font = f; g.fillStyle = col; g.textBaseline = 'middle'; g.fillText(text, 15, 78);
    const m = logo3D(c, { h: h * 1.3, depth: .06, res: 90, dayEI: .2 }); if (m) mountLogo(m, p.x + p.nx * .05, G0 + y, p.z + p.nz * .05, p.nx, p.nz); };
  sign3('SHAKE SHACK', '#1b1b1b', .55, -1104.3, -300.9, 4.4, '"Helvetica Neue",Arial,sans-serif');
  sign3('BLUE BOTTLE COFFEE', '#2d6fb7', .4, -1106.7, -286.4, 4.4, '"Helvetica Neue",Arial,sans-serif');
  // 충돌
  { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(shp(Pin), { depth: 12, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
  scene.add(grp); world.heroNight = (world.heroNight || []).concat(night); world.ncb = grp;
  console.log('NCB bldg', P.length, 'pts', NM, 'modules', 'perimeter', L.toFixed(1));
}
// ------------------------------------------------------------ PLATEAU 2024 이후 준공되어 게임에 없던 건물들 (게임 안에서 PLATEAU 높이를 직접 측정해 빈 땅임을 확인)
//  외곽: OSM way 실측 / 층수·높이: 각 사업자 준공 보도자료·福岡市 天神ビッグバンボーナス 인정 빌딩 페이지 / 외벽: 준공 사진 판독
function ntSoffits(P, ys, mat) { // 층마다 바닥 아랫면(위층이 튀어나온 곳이 비어 보이지 않게)
  for (const y of ys) { const g = new THREE.ShapeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z)))); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = groundY + y - .02; scene.add(m); } }
function ntText(text, col, h, x, y, z, nx, nz, o = {}) { const fpx = 120, c = document.createElement('canvas'), g = c.getContext('2d'), f = `${o.w || 700} ${fpx}px ${o.font || '"Helvetica Neue",Arial,sans-serif'}`; g.font = f;
  c.width = Math.ceil(g.measureText(text).width) + 30; c.height = 156; g.font = f; g.fillStyle = col; g.textBaseline = 'middle'; g.fillText(text, 15, 78);
  const m = logo3D(c, { h: h * 1.3, depth: o.d || .08, res: o.res || 90, dayEI: o.dayEI ?? .15 }); return m ? mountLogo(m, x, groundY + y, z, nx, nz) : null; }
// 天神ビジネスセンターⅡ — 2026-06-30 준공, 8-04 개업. 天神1-10-10, 높이 약 87.5m, 지상 18층·塔屋 2층, 건축면적 약 3,517㎡, 디자인 重松象平/OMA
//  보도자료: "建物ボリュームの角を緩やかな曲線で削りとった" / 준공 사진(福岡地所 PR TIMES 2026-07-09): 전면 반사 유리 커튼월, 층마다 가로 줄눈, 저층부 모서리가 층 단위로 계단지며 곡면으로 깎임
// ------------------------------------------------------------ 天神1丁目, 渡辺通り 동쪽 두 블록: 天神ツインビル · 天神大樹 · 天神愛眼ビル
//  (市役所·大丸·ワンビル·ソラリア 사이에 PLATEAU 상자로 남아 있던 곳)
//  블록 좌표: 원점 = 大樹 부지 남동 모서리(OSM way 1055866945), u = 서쪽(渡辺通り 쪽), v = 북쪽. 블록이 16° 돌아가 있어 이 축으로 치수를 잡는다.
const TB_O = [555.4, -167.5], TB_U = [.9616, -.2744], TB_V = [.2778, .9607];
const tbW = (u, v) => [TB_O[0] + u * TB_U[0] + v * TB_V[0], TB_O[1] + u * TB_U[1] + v * TB_V[1]];
// 사각형·기둥을 모아 메시 하나로 만드는 도우미 (y는 절대 높이)
function tbGeo() {
  const pos = [];
  const o = { pos,
    quad(a, b, c, d) { pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]); },
    // 아래 사각형 중심 b, 위 사각형 중심 t([x,y,z]), 수평 축 ax([x,z] 단위벡터), 반치수 ha(축 방향)·hp(직각 방향). 기울어진 기둥도 이 함수로.
    prism(b, t, ax, ha, hp) { const px = -ax[1], pz = ax[0]; const c = (q, i, j) => [q[0] + ax[0] * ha * i + px * hp * j, q[1], q[2] + ax[1] * ha * i + pz * hp * j];
      const B = [c(b, -1, -1), c(b, 1, -1), c(b, 1, 1), c(b, -1, 1)], T = [c(t, -1, -1), c(t, 1, -1), c(t, 1, 1), c(t, -1, 1)];
      for (let i = 0; i < 4; i++) o.quad(B[i], B[(i + 1) % 4], T[(i + 1) % 4], T[i]); o.quad(T[0], T[1], T[2], T[3]); o.quad(B[3], B[2], B[1], B[0]); },
    box(x, z, y0, y1, ax, ha, hp) { o.prism([x, y0, z], [x, y1, z], ax, ha, hp); },
    mesh(mat, shadow = true) { if (!pos.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = true; scene.add(m); return m; } };
  return o;
}
// 낮은 다면체 덤불 여러 개를 메시 하나로: list = [x, y, z, 반지름, 세로배율]
function tbShrubs(list, mat) { if (!list.length) return null; const ico = new THREE.IcosahedronGeometry(1, 0), base = (ico.index ? ico.toNonIndexed() : ico).attributes.position.array, pos = new Float32Array(list.length * base.length);
  list.forEach((s, k) => { const o = k * base.length, ca = Math.cos(k * 2.4), sa = Math.sin(k * 2.4); for (let i = 0; i < base.length; i += 3) { const x = base[i] * ca - base[i + 2] * sa, z = base[i] * sa + base[i + 2] * ca; pos[o + i] = s[0] + x * s[3]; pos[o + i + 1] = s[1] + base[i + 1] * s[3] * (s[4] || .8); pos[o + i + 2] = s[2] + z * s[3]; } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.castShadow = true; scene.add(m); return m; }
const tbRng = seed => { let s = seed * 9301 + 49297; return () => (s = (s * 16807) % 2147483647) / 2147483647; };

// 天神ツインビル — 天神1-6-8, 1990 준공, 지상 14층 (임대 사무실 안내 officee). 福岡信用金庫 본점이 있는 건물(Commons 사진 제목)
//  외곽: OSM way 178655078 = PLATEAU 바닥 외곽(같은 8각). 높이: PLATEAU 옥상 60.5m
//  사진(Commons 'Headquarters of Fukuoka Shinkin Bank and Daimaru…' 2017-11-11 북서쪽에서 / 'Tenjin Bus Center INT the SE view…' 2025-02-24 / 'Fureai Dōri the SSE view…' 2025-05-05 북동쪽에서):
//   회갈색 타일 벽 + 흰 테두리 네모 창(층마다 한 줄), 두 동이 대각선으로 어긋나 붙음, 모서리마다 움푹 들어간 자리에 발코니가 층층이,
//   서쪽 면 꼭대기는 북쪽이 높고 남쪽으로 내려오는 둥근 벽(세로 슬릿 4개), 북쪽 면 꼭대기는 그 높이로 이어짐, 아래 2개 층은 밝은 돌 기둥 열주
//  동쪽 면 꼭대기는 사진을 찾지 못해 서쪽과 같게 처리
function buildTenjinTwin() {
  const G = groundY, A = [588.3, -203.6], B = [581.7, -228.6], C = [573.4, -226.6], D = [567.6, -248.2], E = [532.1, -238.7], F = [538.0, -218.6], Gq = [543.3, -220.1], H = [550.4, -193.5];
  const P0 = [A, B, C, D, E, F, Gq, H], convex = [0, 1, 3, 4, 5, 7], S = 2.8;
  const P = [], blank = [], notches = [];
  P0.forEach((X, i) => { if (!convex.includes(i)) { P.push(X); return; } const a = P0[(i + 7) % 8], b = P0[(i + 1) % 8], la = Math.hypot(a[0] - X[0], a[1] - X[1]), lb = Math.hypot(b[0] - X[0], b[1] - X[1]);
    const da = [(a[0] - X[0]) / la, (a[1] - X[1]) / la], db = [(b[0] - X[0]) / lb, (b[1] - X[1]) / lb], p1 = [X[0] + da[0] * S, X[1] + da[1] * S], p2 = [X[0] + db[0] * S, X[1] + db[1] * S], inn = [X[0] + (da[0] + db[0]) * S, X[1] + (da[1] + db[1]) * S];
    blank.push(P.length, P.length + 1); P.push(p1, inn, p2); notches.push({ X, p1, p2, inn, da, db }); });
  const tile = 0x857c72, stone = 0xcfc7b8, FH = 4.0, Y0 = 10.5, NF = 12, WW = 2.3, WH = 1.65, SILL = 1.05, PITCH = 3.6, MINL = 3;
  buildFacadeBldg({ name: 'TenjinTwin', vols: [
    { poly: P, y0: 0, y1: Y0, parapet: 0, blank, floors: [{ h: 5.6, kind: 'shop', head: .9 }, { h: 4.9, kind: 'shop', head: 1.3 }], skin: { glass: 0x2e3940, wall: stone, mull: stone, spand: .5, pitch: 4.6, mullW: 1.2, mullD: .3, recess: .5, minLen: MINL }, seed: 81 },
    { poly: P, y0: Y0, y1: Y0 + NF * FH, parapet: 2, blank, floors: Array.from({ length: NF }, () => ({ h: FH })), skin: { glass: 0x55626c, wall: tile, mull: tile, punched: true, ww: WW, wh: WH, sill: SILL, pitch: PITCH, recess: .22, lit: .4, minLen: MINL }, seed: 82 } ] });
  // 흰 창틀 + 층마다 가는 밝은 줄(창대 높이) — 창 위치는 위 키트와 같은 식으로 계산
  const sg = fkPolyOrient(P), fr = tbGeo(), ln = tbGeo();
  for (let i = 0; i < P.length; i++) { if (blank.includes(i)) continue; const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < MINL) continue;
    const tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg, at = (s, y, o) => [x1 + tx * s + nx * o, G + y, z1 + tz * s + nz * o], n = Math.max(1, Math.floor(L / PITCH)), w = L / n;
    for (let f = 0; f < NF; f++) { const ya = Y0 + f * FH, y0 = ya + SILL, y1 = y0 + WH;
      ln.quad(at(0, ya + .02, .06), at(L, ya + .02, .06), at(L, ya + .14, .06), at(0, ya + .14, .06));
      for (let k = 0; k < n; k++) { const s0 = k * w + (w - WW) / 2, s1 = s0 + WW, o = .07;
        fr.quad(at(s0 - .08, y0 - .13, o), at(s1 + .08, y0 - .13, o), at(s1 + .08, y0, o), at(s0 - .08, y0, o)); fr.quad(at(s0 - .08, y1, o), at(s1 + .08, y1, o), at(s1 + .08, y1 + .08, o), at(s0 - .08, y1 + .08, o));
        fr.quad(at(s0 - .08, y0, o), at(s0, y0, o), at(s0, y1, o), at(s0 - .08, y1, o)); fr.quad(at(s1, y0, o), at(s1 + .08, y0, o), at(s1 + .08, y1, o), at(s1, y1, o)); } } }
  // 벽 바로 앞에 붙는 얇은 면은 깊이값을 앞으로 당겨 벽과 번갈아 보이지 않게 함
  const decal = (c, r) => new THREE.MeshStandardMaterial({ color: c, roughness: r, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  fr.mesh(decal(0xece9e2, .55), false); ln.mesh(decal(0xa69d92, .7), false);
  // 모서리 발코니: 움푹한 자리의 어두운 안벽 + 층마다 타일 난간 상자
  const dk = tbGeo(), bal = tbGeo(), crn = [], YR0 = Y0 + NF * FH;
  for (const nt of notches) { const { X, da, db } = nt, at = (ta, tb) => [X[0] + da[0] * ta + db[0] * tb, X[1] + da[1] * ta + db[1] * tb];
    for (let f = 0; f < NF; f++) { const ya = G + Y0 + f * FH;
      const c = at((S + .05) / 2, (S + .05) / 2); bal.box(c[0], c[1], ya - .15, ya + 1.15, da, (S + .65) / 2, (S + .65) / 2);           // 난간 상자: 벽 속으로 0.35m 묻고 바깥으로 0.3m 내밈
      const c1 = at(S - .15, S / 2 + .01), c2 = at(S / 2 + .01, S - .15); dk.box(c1[0], c1[1], ya + 1.0, ya + FH - .05, da, .15, S / 2 - .01); dk.box(c2[0], c2[1], ya + 1.0, ya + FH - .05, da, S / 2 - .01, .15); } // 안벽 앞 어두운 유리(두께 0.3m, 위아래는 난간 상자 속으로)
    // 꼭대기: 움푹한 자리 위를 막는 천장과 처마(58.5~60.5m)
    const p3 = (q, y) => [q[0], G + y, q[1]], p1 = at(S, 0), p2 = at(0, S), inn = at(S, S); crn.push([p3(p1, YR0), p3(X, YR0), p3(X, YR0 + 2), p3(p1, YR0 + 2)], [p3(X, YR0), p3(p2, YR0), p3(p2, YR0 + 2), p3(X, YR0 + 2)], [p3(p1, YR0), p3(X, YR0), p3(p2, YR0), p3(inn, YR0)]); }
  dk.mesh(new THREE.MeshStandardMaterial({ color: 0x1f2428, roughness: .25, metalness: .5 }), false); bal.mesh(new THREE.MeshStandardMaterial({ color: 0x8f867b, roughness: .75 }));
  // 꼭대기 벽: 서·동쪽은 북쪽이 높은 둥근 벽, 북쪽은 그 높이 그대로. 두께 0.7m, 맨 위층 천장(58.5m)부터 올림
  const YR = Y0 + NF * FH, YP = YR + 2, RISE = t => .3 + 5.2 * (Math.sqrt(1 - (.94 * t) ** 2) - .341) / .659, cw = tbGeo(), slot = tbGeo();
  // sInt: 이 거리부터는 건물 안쪽(옥상 위)을 지나는 구간 — 거기는 파라펫이 없으므로 옥상 바닥(58.5m)부터, 나머지는 파라펫 꼭대기(60.5m)부터 올려 겹치는 면이 없게 함
  const wall = (p, q, inward, top, slots, sInt = 1e9) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]), tx = (q[0] - p[0]) / L, tz = (q[1] - p[1]) / L, TH = .7, at = (s, y, o) => [p[0] + tx * s - inward[0] * o, G + y, p[1] + tz * s - inward[1] * o];
    const br = []; for (let k = 0; k <= 18; k++) br.push(k * L / 18); if (sInt < L) br.push(sInt); br.sort((a, b) => a - b);
    for (let k = 0; k < br.length - 1; k++) { const s0 = br[k], s1 = br[k + 1]; if (s1 - s0 < .01) continue; const h0 = YP + top(s0 / L), h1 = YP + top(s1 / L), yb = (s0 + s1) / 2 > sInt ? YR : YP;
      cw.quad(at(s0, yb, 0), at(s1, yb, 0), at(s1, h1, 0), at(s0, h0, 0)); cw.quad(at(s0, YR, -TH), at(s1, YR, -TH), at(s1, h1, -TH), at(s0, h0, -TH)); cw.quad(at(s0, h0, 0), at(s1, h1, 0), at(s1, h1, -TH), at(s0, h0, -TH)); }
    cw.quad(at(0, YP, 0), at(0, YP + top(0), 0), at(0, YP + top(0), -TH), at(0, YP, -TH)); cw.quad(at(L, YP, 0), at(L, YP + top(1), 0), at(L, YP + top(1), -TH), at(L, YP, -TH));
    if (slots) for (const t of [.47, .53, .59, .65]) { const s = t * L; slot.quad(at(s - .22, YP + .7, .1), at(s + .22, YP + .7, .1), at(s + .22, YP + 2.4, .1), at(s - .22, YP + 2.4, .1)); } };
  const inw = (p, q, ref) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = [(q[1] - p[1]) / L, -(q[0] - p[0]) / L], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; return (ref[0] - m[0]) * n[0] + (ref[1] - m[1]) * n[1] > 0 ? n : [-n[0], -n[1]]; };
  const cN = [(A[0] + B[0] + Gq[0] + H[0]) / 4, (A[1] + B[1] + Gq[1] + H[1]) / 4], cS = [(C[0] + D[0] + E[0] + F[0]) / 4, (C[1] + D[1] + E[1] + F[1]) / 4], flat = () => RISE(0);
  wall(A, B, inw(A, B, cN), RISE, true); wall(H, Gq, inw(H, Gq, cN), RISE, false); wall(H, A, inw(H, A, cN), flat, false);   // 북쪽 동
  wall(C, D, inw(C, D, cS), RISE, true); wall(F, E, inw(F, E, cS), RISE, false); wall(F, C, inw(F, C, cS), flat, false, Math.hypot(Gq[0] - F[0], Gq[1] - F[1]));     // 남쪽 동(북벽은 북쪽 동 옥상 위를 지남)
  for (const q of crn) cw.quad(...q);
  cw.mesh(new THREE.MeshStandardMaterial({ color: tile, roughness: .7, metalness: .15 })); slot.mesh(decal(0x1c1f22, .6), false);
  // 옥상 설비동(PLATEAU 62~64m 작은 상자들 자리에 동마다 하나)
  const ph = tbGeo(), ax = [(H[0] - A[0]) / 39.2, (H[1] - A[1]) / 39.2]; ph.box(cN[0], cN[1], G + YR, G + YR + 4.6, ax, 9, 5); ph.box(cS[0], cS[1], G + YR, G + YR + 4.6, ax, 8, 4.5); ph.mesh(new THREE.MeshStandardMaterial({ color: 0x9a968f, roughness: .85 }));
}

// 天神愛眼ビル — 渡辺通り에 면한 작은 사무실 건물(大樹 부지 북서 모서리의 별도 필지). 외곽·높이 50.2m: PLATEAU bldg_8de67fc6, 층수 11: OSM way 210412525
//  사진(Commons 'Party leader Edano and Tenjin Aigan Building' 2020-10-18): 밝은 베이지 타일, 층마다 가로로 긴 띠창 9줄, 아래 2개 층 유리, 꼭대기에 루버 띠와 좁아지는 간판 탑
function buildTenjinAigan() {
  const P = [[616.6, -149.0], [629.0, -153.0], [634.1, -137.2], [621.7, -133.2]], c = [625.35, -143.1], sc = k => P.map(p => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]), beige = 0xd3c6ab;
  buildFacadeBldg({ name: 'TenjinAigan', vols: [
    { poly: P, y0: 0, y1: 8.4, parapet: 0, floors: [{ h: 4.4, kind: 'shop', head: .5 }, { h: 4.0, kind: 'shop', head: .5 }], skin: { glass: 0x3f5158, wall: 0x8c8474, mull: 0x6f695d, spand: .35, pitch: 1.9, mullW: .1, mullD: .08, recess: .2 }, seed: 91 },
    { poly: P, y0: 8.4, y1: 40.8, parapet: 0, floors: Array.from({ length: 9 }, () => ({ h: 3.6, head: .45 })), skin: { glass: 0x8aa3ae, wall: beige, mull: 0xe6dfcf, spand: 1.45, pitch: 1.45, mullW: .06, mullD: .04, recess: .16, lit: .45 }, seed: 92 },
    { poly: sc(.97), y0: 40.8, y1: 45.6, parapet: .5, floors: [{ h: 4.8, kind: 'solid' }], skin: { glass: 0x333333, wall: 0xb9ad94, mull: 0xb9ad94 }, seed: 93 },
    { poly: sc(.72), y0: 45.6, y1: 49.7, parapet: .5, floors: [{ h: 4.1, kind: 'solid' }], skin: { glass: 0x333333, wall: beige, mull: beige }, seed: 94 } ] });
  // 루버 띠(어두운 가로줄)
  const lv = tbGeo(), Q = sc(.975), sg = fkPolyOrient(Q); for (let i = 0; i < 4; i++) { const [x1, z1] = Q[i], [x2, z2] = Q[(i + 1) % 4], L = Math.hypot(x2 - x1, z2 - z1), tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg;
    for (let y = 41.6; y < 44.4; y += .45) lv.quad([x1 + tx * 1.2 + nx * .07, groundY + y, z1 + tz * 1.2 + nz * .07], [x2 - tx * 1.2 + nx * .07, groundY + y, z2 - tz * 1.2 + nz * .07], [x2 - tx * 1.2 + nx * .07, groundY + y + .22, z2 - tz * 1.2 + nz * .07], [x1 + tx * 1.2 + nx * .07, groundY + y + .22, z1 + tz * 1.2 + nz * .07]); }
  lv.mesh(new THREE.MeshStandardMaterial({ color: 0x4a4740, roughness: .8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), false);
}

// 天神大樹(TENJIN TAIJU) — イムズ 자리(天神1-7)의 복합 빌딩. 三菱地所, 지상 21층·지하 4층, 높이 약 91m, 2027-05 말 준공 예정 (三菱地所 2026-08-31 보도자료, 福岡市 게재본)
//  아직 공사 중이라 공개된 완성 예상도대로 만든다. PLATEAU에는 철거된 イムズ(69.5m)가 남아 있어 숨김.
//  층 구성(보도자료): B2~2F 상업 / 1~3F·16~20F エースホテル / 3~5F·7~15F 오피스 / 6F 기계실(2022 단면도)
//  예상도(Impress Watch 2022-08-30·2024-05-15·2026-08-31 게재, 三菱地所 제공):
//   상부는 짙은 가로 띠 사이에 九州産 CLT 나무 판을 불규칙하게 세운 외장, 호텔 층은 칸마다 발코니와 화분,
//   7층 밑으로 붉은 갈색 돌 기둥이 바깥으로 기울어 받치고(남쪽 면에 줄지어, 남쪽 두 모서리는 V자), 기둥 사이 층층이 녹화 테라스,
//   渡辺通り 쪽 저층은 계단식 녹화 덩어리, 市役所 광장 쪽 저층은 나무 격자 유리 상자, 북동 모서리에 녹화 기둥
//  치수: 남쪽 입면 예상도에서 높이 91m 기준으로 폭 약 66m, 渡辺通り 쪽 예상도에서 깊이 약 52m. 건물 외곽 도면은 공개된 것이 없어 부지(OSM 도로 중심선에서 역산)에 맞춰 잡음.
//   북서쪽은 愛眼ビル 뒤로 물러난 형태(예상도). 북쪽 면은 예상도에 나오지 않아 다른 면과 같은 외장으로 처리.
function buildTenjinTaiju() {
  const G = groundY, W = tbW, U = TB_U, V = TB_V, R = tbRng(77), poly = a => a.map(p => W(p[0], p[1]));
  const YT = 29.5, FO = 4.3, YH = YT + 9 * FO, FHt = 3.7, YR = YH + 5 * FHt, YC = 91;
  const Tb = [[-2, -4], [62, -4], [62, 29], [49.5, 29], [49.5, 50], [-2, 50]], T = poly(Tb);
  const LR = poly([[0, 3], [57, 3], [57, 29], [49.5, 29], [49.5, 50], [0, 50]]), PY = poly([[57, 3], [65.5, 3], [65.5, 28], [57, 28]]);
  const CR = poly([[-2, -4], [62, -4], [62, 29], [49.5, 29], [49.5, 36], [30, 36], [30, 50], [-2, 50]]);
  const bronze = 0x3a3531, wood = [0xc2a06e, 0xb08a5c, 0xcfb083];
  const skG = { glass: 0x3d4a50, wall: bronze, mull: 0x2f2b28, spand: .4, pitch: 2.4, mullW: .1, mullD: .08, recess: .2, glow: 0xffd9a8 };
  buildFacadeBldg({ name: 'TenjinTaiju', vols: [
    { poly: LR, y0: 0, y1: 11, parapet: 0, floors: [{ h: 6, kind: 'shop', head: .6 }, { h: 5, kind: 'shop', head: .6 }], skin: skG, seed: 101 },
    { poly: PY, y0: 0, y1: 11, parapet: 0, blank: [3], floors: [{ h: 6, kind: 'shop', head: .6 }, { h: 5, kind: 'shop', head: .6 }], skin: skG, seed: 102 },
    { poly: LR, y0: 11, y1: 24.5, parapet: 0, floors: [{ h: 4.5 }, { h: 4.5 }, { h: 4.5 }], skin: { glass: 0x4a5961, wall: bronze, mull: 0xb08a5c, spand: .7, pitch: 2.4, mullW: .14, mullD: .28, recess: .2, lit: .55, glow: 0xffe0b0, sub: 1 }, seed: 103 },
    { poly: LR, y0: 24.5, y1: YT + .4, parapet: 0, floors: [{ h: 5.4, kind: 'solid' }], skin: { glass: 0x333333, wall: 0x332f2c, mull: 0x332f2c }, seed: 104 },
    { poly: T, y0: YT, y1: YH, parapet: 0, floors: Array.from({ length: 9 }, () => ({ h: FO })), skin: { glass: 0x56646e, wall: bronze, mull: bronze, spand: .85, pitch: 1.8, mullW: .07, mullD: .05, recess: .3, lit: .4 }, seed: 105 },
    { poly: T, y0: YH, y1: YR, parapet: 0, floors: Array.from({ length: 5 }, () => ({ h: FHt })), skin: { glass: 0x4a5863, wall: bronze, mull: bronze, spand: .5, pitch: 3.6, mullW: .12, mullD: .06, recess: .9, lit: .5, glow: 0xffd6a0 }, seed: 106 },
    { poly: CR, y0: YR, y1: YC, parapet: .4, floors: [{ h: YC - YR, kind: 'solid' }], skin: { glass: 0x333333, wall: 0x403a36, mull: 0x403a36 }, seed: 107 } ] });
  ntSoffits(T, [YT], new THREE.MeshStandardMaterial({ color: 0x4a423c, roughness: .8 }));
  // 상부 외장: 층마다 짙은 띠 + 나무 판(오피스 층은 불규칙, 호텔 층은 3.6m 칸마다) + 호텔 발코니 화분
  const band = tbGeo(), fins = wood.map(() => tbGeo()), plant = tbGeo(), shr = [], sg = fkPolyOrient(T);
  const edges = (Q, s) => Q.map((p, i) => { const q = Q[(i + 1) % Q.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), tx = (q[0] - p[0]) / L, tz = (q[1] - p[1]) / L; return { p, L, t: [tx, tz], n: [tz * s, -tx * s] }; });
  edges(T, sg).forEach((e, ei) => { const pt = (s, o) => [e.p[0] + e.t[0] * s + e.n[0] * o, e.p[1] + e.t[1] * s + e.n[1] * o], thin = ei === 2 || ei === 3; // 愛眼ビル 뒤로 물러난 두 면은 나무 판을 성기게
    for (let f = 0; f <= 14; f++) { const y = f <= 9 ? YT + f * FO : YH + (f - 9) * FHt, c = pt(e.L / 2, .28); band.box(c[0], c[1], G + y - .28, G + y + .22, e.t, e.L / 2 + .28, .3); }
    for (let f = 0; f < 9; f++) { const y0 = G + YT + f * FO + .22, y1 = G + YT + (f + 1) * FO - .28; let s = R() * 1.4 + .3;
      while (s < e.L - .6) { const w = [.28, .28, .45, .7, 1.0][Math.floor(R() * 5)], c = pt(s + w / 2, .3); fins[Math.floor(R() * 3)].box(c[0], c[1], y0, y1, e.t, w / 2, .24); s += w + (.75 + R() * 2.3) * (thin ? 2.2 : 1); } }
    const n = Math.max(1, Math.round(e.L / 3.6)), w = e.L / n;
    for (let f = 0; f < 5; f++) { const y0 = G + YH + f * FHt + .22, y1 = G + YH + (f + 1) * FHt - .28;
      for (let k = 0; k <= n; k++) { const c = pt(Math.min(e.L - .45, Math.max(.45, k * w)), .3); fins[(k + f) % 3].box(c[0], c[1], y0, y1, e.t, .45, .26); }
      for (let k = 0; k < n; k++) { if (R() > (thin ? .8 : .55)) continue; const c = pt((k + .5) * w, .12); plant.box(c[0], c[1], y0 + .25, y0 + .8, e.t, w / 2 - .75, .28); for (let j = -1; j <= 1; j++) { const q = pt((k + .5) * w + j * (w / 2 - 1.1) * .8, .12); shr.push([q[0], y0 + 1.0, q[1], .42 + R() * .2, .7]); } } } });
  edges(CR, fkPolyOrient(CR)).forEach(e => { const n = Math.max(1, Math.round(e.L / 3.6)), w = e.L / n; for (let k = 0; k <= n; k++) { const s = Math.min(e.L - .45, Math.max(.45, k * w)), x = e.p[0] + e.t[0] * s + e.n[0] * .3, z = e.p[1] + e.t[1] * s + e.n[1] * .3; fins[k % 3].box(x, z, G + YR + .2, G + YC + .5, e.t, .4, .24); } });
  band.mesh(new THREE.MeshStandardMaterial({ color: 0x302c29, roughness: .55, metalness: .35 })); fins.forEach((g, i) => g.mesh(new THREE.MeshStandardMaterial({ color: wood[i], roughness: .78 })));
  // 저층: 바깥으로 기운 돌 기둥(남쪽 9칸, 두 모서리는 V자) + 기둥 사이 녹화 테라스
  const col = tbGeo(), slab = tbGeo(), P3 = (u, v, y) => { const p = W(u, v); return [p[0], G + y, p[1]]; }, base = (u, v) => { const p = W(u, v); addCollider(p[0], p[1], 1.1); return [p[0], G, p[1]]; };
  for (let k = 1; k < 9; k++) { const u = 62 - k * 64 / 9; col.prism(base(u, 2.2), P3(u, -3.3, YT), U, .65, .9); }
  for (const [ub, ut] of [[57.6, 61.3], [-.9, -1.3]]) { /* 남동 모서리 밑동은 저층 유리벽 바깥(동쪽)에 둠 */ col.prism(base(ub, 2.4), P3(ut, -3.3, YT), U, .7, .95); col.prism(P3(ub, 2.4, 0), P3(ut, 9.5, YT), V, .7, .95); }
  col.mesh(new THREE.MeshStandardMaterial({ color: 0x8b5e50, roughness: .8 }));
  for (const y of [11, 15.5, 20, 24.5]) { const vo = 1.9 - 5.5 * y / YT, c = W(30, (3 + vo) / 2), e = W(30, vo + .45); slab.box(c[0], c[1], G + y - .45, G + y, U, 31.3, (3 - vo) / 2 + .25); plant.box(e[0], e[1], G + y, G + y + .5, U, 31.1, .42);
    for (let u = -.6; u < 61; u += 1.5 + R() * 1.6) { const p = W(u, vo + .45 + (R() - .5) * .3); shr.push([p[0], G + y + .75 + R() * .3, p[1], .55 + R() * .5, .8 + R() * .5]); } }
  const gbox = tbGeo(), lat = tbGeo(), gm = new THREE.MeshStandardMaterial({ color: 0x51626b, roughness: .1, metalness: .55, emissive: 0xffdcae, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(gm);
  // 渡辺通り 쪽 계단식 녹화: 2층 지붕(11m) 위로 4단, 위로 갈수록 건물 쪽으로 물러남
  for (let k = 0; k < 4; k++) { const uo = 64 - k * 1.9, v0 = 4.6 + k * 1.6, v1 = 26.8 - k * 1.2, y0 = 11 + k * 4.6, c = W((57 + uo) / 2, (v0 + v1) / 2); gbox.box(c[0], c[1], G + y0, G + y0 + 4.15, U, (uo - 57) / 2, (v1 - v0) / 2); slab.box(c[0], c[1], G + y0 + 4.15, G + y0 + 4.6, U, (uo - 57) / 2 + .25, (v1 - v0) / 2 + .25); }
  for (let k = 0; k <= 3; k++) { const uo = k === 0 ? 65.5 : 64 - (k - 1) * 1.9, v0 = k === 0 ? 3 : 4.6 + (k - 1) * 1.6, v1 = k === 0 ? 28 : 26.8 - (k - 1) * 1.2, y = k === 0 ? 11 : 11 + k * 4.6, c = W(uo - .5, (v0 + v1) / 2);
    plant.box(c[0], c[1], G + y - .9, G + y + .5, V, (v1 - v0) / 2, .55);
    for (let v = v0 + .4; v < v1; v += .8 + R() * .7) { const p = W(uo - .4 - R() * 1.1, v); shr.push([p[0], G + y + .75 + R() * .5, p[1], .7 + R() * .7, .8 + R() * .7]); if (R() < .5) { const q = W(uo + .15, v + .4); shr.push([q[0], G + y - .5 - R() * 1.2, q[1], .5 + R() * .3, 1.3]); } }
    for (const vv of [v0 + .5, v1 - .5]) for (let u = 57.6; u < uo - .8; u += 1.2 + R()) { const p = W(u, vv); shr.push([p[0], G + y + .7 + R() * .3, p[1], .55 + R() * .45, .9]); } }
  slab.mesh(new THREE.MeshStandardMaterial({ color: 0x35312e, roughness: .6, metalness: .3 }));
  // 市役所 광장 쪽: 저층에서 튀어나온 유리 상자 2개(나무 격자) + 북동 모서리 녹화 기둥
  for (const [v0, v1, y0, y1] of [[9, 25, 11, 20], [29, 45, 15.5, 24.5]]) { const c = W(-.9, (v0 + v1) / 2); gbox.box(c[0], c[1], G + y0, G + y1, V, (v1 - v0) / 2, .9);
    for (let v = v0; v <= v1 + .01; v += .8) { const p = W(-1.95, v); lat.box(p[0], p[1], G + y0, G + y1, V, .06, .12); } for (const y of [y0, (y0 + y1) / 2, y1]) { const p = W(-1.95, (v0 + v1) / 2); lat.box(p[0], p[1], G + y - .12, G + y + .12, V, (v1 - v0) / 2, .14); } }
  gbox.mesh(gm); lat.mesh(new THREE.MeshStandardMaterial({ color: 0xc49a63, roughness: .75 }));
  const leaf = new THREE.MeshStandardMaterial({ color: 0x4a7236, roughness: 1, flatShading: true });
  for (const [u, v] of [[-1.0, 48.8], [-1.0, 40.5]]) { const p = W(u, v); addCollider(p[0], p[1], 1.2); const m = new THREE.Mesh(new THREE.CylinderGeometry(.8, .8, YT, 9), new THREE.MeshStandardMaterial({ color: 0x3f6330, roughness: 1, flatShading: true })); m.position.set(p[0], G + YT / 2, p[1]); m.castShadow = true; scene.add(m);
    for (let y = 1.5; y < YT - 1; y += 1.1) { const a = y * 2.1; shr.push([p[0] + Math.cos(a) * .8, G + y, p[1] + Math.sin(a) * .8, .45 + R() * .25, 1]); } }
  // 옥상 테라스(북서쪽, 루프톱 바 자리) 난간 + 화분
  const rail = tbGeo();
  for (const [u0, v0, u1, v1, ax] of [[49.35, 36, 49.35, 50, V], [30, 49.85, 49.5, 49.85, U]]) { const c = W((u0 + u1) / 2, (v0 + v1) / 2); rail.box(c[0], c[1], G + YR, G + YR + 1.1, ax, Math.hypot(u1 - u0, v1 - v0) / 2, .15); }
  rail.mesh(new THREE.MeshStandardMaterial({ color: 0x302c29, roughness: .55, metalness: .35 }));
  for (let u = 32; u < 48; u += 2.2) { const p = W(u, 48.6); shr.push([p[0], G + YR + .7, p[1], .7, .9]); }
  plant.mesh(new THREE.MeshStandardMaterial({ color: 0x4a6f37, roughness: 1 })); tbShrubs(shr, leaf);
}
// ------------------------------------------------------------ 岩田屋 新館 — 사진 기준으로 다시 만듦
//  동쪽 끝(탑·흰 벽·물결 모서리)의 평면과 높이: PLATEAU LOD2 bldg_b7db7a16 지붕 꼭짓점 실측값
//   · 탑 42.7m: (u -0.9~5, v 4.2~13.6) / 물결 지붕 36.2m, 외곽 (3.1,21)→(9.3,25.6)→(11.4,28.7)→(14.3,30.4)→(17.6,30.7): 볼록-오목-볼록 한 번 굽는 S자 / 본체 지붕 37m
//  본체 외곽과 남쪽 면 위치: OSM '岩田屋新館' (본관과 잇는 다리가 이 선에 닿아 있어 그대로 둠 — PLATEAU보다 1.2~1.5m 남쪽)
//  사진: 사용자 제공 스트리트뷰(동쪽 교차로에서) + Commons 'Iwataya - Tenjin Head Store'(2007-10-24) · 'Iwataya Main Building and Kirameki-dori Central Crossroads'(2015-06-04)
//   · 물결 모서리: 유리 띠 12줄(맨 아래 짧은 불투명 띠 + 10줄 + 맨 위 안으로 물러난 짧은 띠), 띠 사이는 얇은 어두운 회색 턱, 불투명 띠와 투명 띠가 번갈아, 유리 뒤 흰 기둥 세로줄, 위로 더 내민 물결 지붕판
//   · 그 북쪽: 2층 높이 위에 뜬 흰 판벽(위쪽 파란 IWATAYA) → 더 북쪽에 길 쪽으로 튀어나온 유리 탑(꼭대기 파란 네모판 2개)
//   · 남쪽 면(본관과 마주 보는 길): 세로 골 패널 벽, 그 위 두 층은 물러난 유리 + 흰 가는 기둥 + 얇은 처마
//  물결 아래 띠 높이(9.6m)와 흰 벽 꼭대기(39.8m)는 사진 비율로 잡은 값. 북·서쪽 면은 이웃 건물에 가려 사진이 없어 민벽.
function tj3IwatayaAnnex(grp) {
  const G = groundY, O = [787.6, -204.3], A = [.959, -.283], B = [-.283, -.959]; // u = 서쪽(북면을 따라), v = 남쪽
  const L = (u, v) => [O[0] + A[0] * u + B[0] * v, O[1] + A[1] * u + B[1] * v], P3 = (u, v, y) => { const p = L(u, v); return [p[0], G + y, p[1]]; }, poly = a => a.map(p => L(p[0], p[1]));
  const YP = 9.6, YR = 35.6 /* 물결 지붕판 밑(윗면 36.2) */, YB = 36.8 /* 본체 지붕 */, YS = 25.9 /* 남면 패널 벽 꼭대기 */, YW = 39.8, YT = 42.7;
  const cream = 0xdbdad3, white = 0xecebe6;
  const MB = [[90.7, 2.1], [59.2, 2.1], [59.1, 0], [2, 0], [2, 13.8], [4, 13.8], [4, 19.5], [7, 19.5], [16.5, 27.5], [27, 27.5], [27, 31.9], [63.5, 31.3], [67.6, 31.2], [77.1, 30.9], [77.2, 28.5], [92.2, 28.1]];
  const MU = [[90.7, 2.1], [59.2, 2.1], [59.1, 0], [2, 0], [2, 13.8], [4, 13.8], [4, 19.5], [7, 19.5], [16.5, 27.5], [27, 27.5], [27, 29.4], [77.1, 28.4], [92.2, 28.1]];
  const TW = [[-.9, 4.2], [5, 4.2], [5, 13.6], [-.9, 13.6]];
  const solid = (h, n = 1) => Array.from({ length: n }, () => ({ h: h / n, kind: 'solid' }));
  buildFacadeBldg({ name: 'IwatayaAnnex', vols: [
    { poly: poly(MB), y0: 0, y1: YS, parapet: 0, floors: solid(YS), skin: { glass: 0x333333, wall: cream, mull: cream }, seed: 201 },
    { poly: poly(MU), y0: YS, y1: YB, parapet: .5, blank: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12], floors: [{ h: (YB - YS) / 2 }, { h: (YB - YS) / 2 }], skin: { glass: 0x7f9a9c, wall: cream, mull: 0xe9ebe8, spand: .7, pitch: 1.75, mullW: .08, mullD: .06, recess: .1, lit: .5 }, seed: 202 },
    // 유리 탑(길 쪽으로 3m쯤 튀어나옴)
    { poly: poly(TW), y0: 0, y1: YT - 3.1, parapet: 0, floors: Array.from({ length: 13 }, () => ({ h: (YT - 3.1) / 13 })), skin: { glass: 0x7fa0aa, wall: 0xdfe3e2, mull: 0x98a3a6, spand: .2, pitch: 3.1, mullW: .1, mullD: .06, recess: .08, lit: .5 }, seed: 203 },
    { poly: poly(TW), y0: YT - 3.1, y1: YT, parapet: 0, floors: solid(3.1), skin: { glass: 0x333333, wall: 0xe6eaea, mull: 0xe6eaea }, seed: 204 } ] });
  const add = (g, mat) => { const m = g.mesh(mat); if (m) grp.add(m); return m; }, std = (c, r = .7, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const decal = (c, r, o = {}) => std(c, r, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  // ── 물결 모서리: 지붕판 외곽선(PLATEAU 꼭짓점을 지나는 매끈한 선) 하나를 모든 층이 공유. 유리는 외곽선에서 1.3m 안쪽.
  //    흰 벽 남쪽 끝 뒤에서 시작 → 동쪽 면의 볼록 → 오목 → 남동 모서리의 볼록 → 남쪽 면 패널 벽의 꺾인 자리(u=27)에서 끝.
  const ctrl = [[3.3, 19.9], [3.0, 21.4], [3.4, 23.6], [5.3, 25.4], [8.1, 25.4], [9.9, 26.0], [10.9, 27.7], [11.3, 29.9], [12.7, 31.7], [14.9, 32.7], [17.8, 33.2], [21.5, 33.3], [24.5, 33.0], [27, 32.6]];
  const curve = new THREE.CatmullRomCurve3(ctrl.map(p => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal'), N = 72, sp = curve.getSpacedPoints(N);
  const cen = [45, 16], W = [];
  for (let i = 0; i <= N; i++) { const a = sp[Math.max(0, i - 1)], b = sp[Math.min(N, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z); let n = [(b.z - a.z) / l, -(b.x - a.x) / l]; if ((sp[i].x - cen[0]) * n[0] + (sp[i].z - cen[1]) * n[1] < 0) n = [-n[0], -n[1]]; W.push({ u: sp[i].x, v: sp[i].z, n }); }
  const at = (i, off, y) => P3(W[i].u + W[i].n[0] * (off - 1.3), W[i].v + W[i].n[1] * (off - 1.3), y); // off = 유리면 기준 바깥쪽 거리
  const NBAND = 12, PB = (YR - .05 - YP) / 11.45, yb = [YP]; for (let k = 1; k < NBAND; k++) yb.push(YP + .75 * PB + (k - 1) * PB); yb.push(YR - .05);
  const gF = tbGeo(), gC = tbGeo(), led = tbGeo(), slab = tbGeo(), strip = tbGeo(), LT = .13, IN = -6.2;
  const stripAt = [.19, .34, .5].map(f => Math.round(f * N));
  for (let k = 0; k < NBAND; k++) { const y0 = yb[k] + (k ? LT : 0), y1 = yb[k + 1] - (k < NBAND - 1 ? LT : 0), rec = k === NBAND - 1 ? -1.3 : 0, g = k % 2 ? gC : gF; // 맨 위 띠는 안으로 물러남
    for (let i = 0; i < N; i++) g.quad(at(i, rec, y0), at(i + 1, rec, y0), at(i + 1, rec, y1), at(i, rec, y1));
    if (k < 9) for (const i0 of stripAt) for (let i = i0; i < i0 + 2; i++) strip.quad(at(i, .07, y0), at(i + 1, .07, y0), at(i + 1, .07, y1), at(i, .07, y1));
    if (k) for (let i = 0; i < N; i++) { const ya = yb[k] - LT, yc = yb[k] + LT; led.quad(at(i, .34, ya), at(i + 1, .34, ya), at(i + 1, .34, yc), at(i, .34, yc)); led.quad(at(i, .34, yc), at(i + 1, .34, yc), at(i + 1, -1.7, yc), at(i, -1.7, yc)); led.quad(at(i, .34, ya), at(i + 1, .34, ya), at(i + 1, -1.7, ya), at(i, -1.7, ya)); } }
  // 물결 지붕판(유리보다 1.5m 더 내밈) + 맨 아래 테두리와 입구 천장
  for (let i = 0; i < N; i++) { for (const y of [YR - .05, YR + .6]) slab.quad(at(i, 1.5, y), at(i + 1, 1.5, y), at(i + 1, IN, y), at(i, IN, y)); slab.quad(at(i, 1.5, YR - .05), at(i + 1, 1.5, YR - .05), at(i + 1, 1.5, YR + .6), at(i, 1.5, YR + .6));
    slab.quad(at(i, .34, YP - .25), at(i + 1, .34, YP - .25), at(i + 1, IN, YP - .25), at(i, IN, YP - .25)); led.quad(at(i, .34, YP - .25), at(i + 1, .34, YP - .25), at(i + 1, .34, YP), at(i, .34, YP)); }
  add(gF, night(std(0xaebbb2, .4, { metalness: .15, emissive: 0xa3957e, emissiveIntensity: 0 }))); add(gC, night(std(0x8a9d9c, .12, { metalness: .45, emissive: 0xffe2b8, emissiveIntensity: 0 })));
  add(led, std(0x8b918c, .6)); add(slab, std(0xc9cbc5, .6)); add(strip, decal(0xe4e7e3, .55));
  // 입구: 굵은 둥근 기둥 + 안쪽 유리(본체 벽 앞)와 2층 바닥 띠
  const colM = std(0xd6d6d0, .6); for (const f of [.3, .56, .8]) { const i = Math.round(f * N), p = L(W[i].u - W[i].n[0] * 2.6, W[i].v - W[i].n[1] * 2.6); const c = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, YP - .25, 16), colM); c.position.set(p[0], G + (YP - .25) / 2, p[1]); c.castShadow = true; grp.add(c); addCollider(p[0], p[1], .65); }
  const sh = tbGeo(), fl = tbGeo(), shm = night(decal(0x3a474b, .2, { metalness: .3, emissive: 0xffe2b8, emissiveIntensity: 0 }));
  const edge = (p, q, o, y0, y1, g, out) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], rf = out || [m[0] - cen[0], m[1] - cen[1]], s = rf[0] * n[0] + rf[1] * n[1] < 0 ? -1 : 1; g.quad(P3(p[0] + n[0] * s * o, p[1] + n[1] * s * o, y0), P3(q[0] + n[0] * s * o, q[1] + n[1] * s * o, y0), P3(q[0] + n[0] * s * o, q[1] + n[1] * s * o, y1), P3(p[0] + n[0] * s * o, p[1] + n[1] * s * o, y1)); return [n[0] * s, n[1] * s]; };
  for (const [p, q, out] of [[[4, 14.2], [4, 19.2]], [[4.3, 19.5], [6.8, 19.5], [0, 1]], [[7.3, 19.75], [16.2, 27.25]], [[16.8, 27.5], [26.6, 27.5], [0, 1]]]) { edge(p, q, .1, .4, YP - .6, sh, out); edge(p, q, .18, 4.6, 5.3, fl, out); }
  add(sh, shm); add(fl, decal(0xd4d6d1, .6));
  // ── 흰 판벽(2층 높이 위에 떠 있고 아래는 네모 기둥 2개) — 물결과 탑 사이, 동쪽을 봄
  const wl = tbGeo(); { const c = L(3.55, 17.3); wl.box(c[0], c[1], G + YP - .33, G + YW, B, 4, .95); for (const v of [14.4, 20.6]) { const p = L(3.5, v); wl.box(p[0], p[1], G, G + YP - .25, B, .45, .45); addCollider(p[0], p[1], .6); } }
  add(wl, std(white, .6));
  // ── 남쪽 면: 세로 골 패널(1.75m 간격) + 7m마다 굵은 기둥과 그 위 흰 가는 기둥, 패널 벽 머리띠, 물러난 유리층 위 지붕 처마
  const rib = tbGeo(), mast = tbGeo(), S0 = [27, 31.9], S1 = [77.1, 30.9], SL = Math.hypot(S1[0] - S0[0], S1[1] - S0[1]), st = [(S1[0] - S0[0]) / SL, (S1[1] - S0[1]) / SL], sn = [-st[1], st[0]], wt = [A[0] * st[0] + B[0] * st[1], A[1] * st[0] + B[1] * st[1]]; // sn = 남쪽(바깥)
  const sp2 = (d, o) => L(S0[0] + st[0] * d + sn[0] * o, S0[1] + st[1] * d + sn[1] * o);
  for (let d = .9; d < SL; d += 1.75) { const p = sp2(d, .2); rib.box(p[0], p[1], G + 1, G + YS, wt, .11, .2); }
  for (let d = .5; d < SL + .1; d += (SL - 1) / 7) { const p = sp2(d, .3), q = sp2(d, .25); rib.box(p[0], p[1], G, G + YS, wt, .42, .3); mast.box(q[0], q[1], G + YS, G + YB, wt, .16, .16); }
  { const c = sp2(SL / 2, .25); rib.box(c[0], c[1], G + YS - .5, G + YS + .12, wt, SL / 2 + .2, .5); const e = sp2(SL / 2, -.6); mast.box(e[0], e[1], G + YB - .05, G + YB + .45, wt, SL / 2 + .6, 2.6); }
  // 물결 끝과 물러난 유리층 사이를 막는 벽(u=27)
  rib.quad(P3(27, 29.4, YS), P3(27, 32, YS), P3(27, 32, YB), P3(27, 29.4, YB));
  add(rib, std(0xe0dfd9, .75)); add(mast, std(white, .5));
  // 탑 꼭대기 파란 네모판(동·남면), 흰 벽 위 IWATAYA 글자(공식 로고 이미지)
  const bl = tbGeo(); edge([-.9, 6.3], [-.9, 8.6], .06, YT - 2.75, YT - .45, bl); edge([-.5, 13.6], [1.8, 13.6], .06, YT - 2.75, YT - .45, bl, [0, 1]); add(bl, decal(0x1f4fa8, .5));
  { const nn = [-A[0], -A[1]], c = L(2.6, 17.3); const t = () => { const Lg = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.iwataya; if (!Lg) return setTimeout(t, 800); const m = logo3D(Lg, { h: 1.7, dayEI: .25 }); if (m) { const w = m.userData.w || 6; m.scale.setScalar(5.6 / w); mountLogo(m, c[0] + nn[0] * .12, G + YW - 2.0, c[1] + nn[1] * .12, nn[0], nn[1]); } }; t(); }
}
function buildTBC2() {
  // 天神ビジネスセンターⅡ — 天神1-10-10, 2026-06-30 준공·8-04 개업, 지상 18층·지하 2층·塔屋 2층, 높이 약 87.5m, 건축면적 약 3,517㎡ (福岡地所 보도자료 2026-07-09). 디자인 重松象平/OMA
  //  도면: OMA 공식 도면(ArchDaily 'Tenjin Business Center II / OMA' — 1~6·10·18층 평면, 동서남북 입면, 단면 3장)
  //   · 평면: 2~6·10층은 평면도 외곽선을 그대로 따옴(계단형 꺾임 포함), 1층은 평면도에서 손으로 읽음, 나머지 층은 입면도의 층별 깎임 폭 + 6·10층 평면의 곡선 모양으로 만듦
  //   · 축척: 평면도의 축척 막대 표기가 입면도와 안 맞아, 18층 평면 넓이 = 공표 건축면적 3,517㎡가 되는 값(동서 68.46m·남북 54.52m)을 씀 → 입면도로 재면 층고 4.5m·전체 약 88m로 공표 높이와 맞음
  //   · 위치·방향: 북쪽 天神ビジネスセンター(Ⅰ)의 PLATEAU 측량 외곽(bldg_ec90d85c)을 기준으로, 평면도에 흐리게 그려진 Ⅰ의 외곽선과의 간격(북쪽 1.9m·서쪽 면 4.43m 안쪽)으로 맞춤. OSM 1194240667은 건물이 아니라 부지 경계(4,085㎡)라 바닥 포장에만 씀
  //  형태: 깎인 곳은 남쪽 두 모서리뿐 — 남서(因幡町通り×福博であい通り, 7개층 아트리움 'アクセラリウム')는 1~3층 서면 거의 전체에서 16층까지, 남동(2개층 아트리움)은 11층까지. 북쪽 두 모서리는 직각, 북면은 Ⅰ과 1.9m 떨어진 뒷면(패널 벽)
  //  재질: 공식 준공 사진(楠瀬友将) — 평평한 면은 푸른 반사 유리, 깎인 면은 층마다 한 칸씩 어긋나는 진회색 틀의 맑은 유리(아래에서 보면 육각형 밑면), 옥상은 2단 유리 스크린 + 나무
  //  추정: 북면 세부(도면 입면만 있고 사진 없음), 옥상 塔屋 크기, 2층 연결 통로의 생김새(평면도의 위치만 확인), 옥상·광장 나무 위치(광장 화분 위치는 1층 평면도)
  const G = groundY, grp = new THREE.Group(); grp.name = 'FK_TBC2'; scene.add(grp);
  const O = [558.04, -92.67], U = [-.9716, .2368], V = [.2368, .9716], W = 68.46, D = 54.52, MOD = 1.83;
  const w2 = (u, v) => [O[0] + U[0] * u + V[0] * v, O[1] + U[1] * u + V[1] * v], P3 = (u, v, y) => { const p = w2(u, v); return [p[0], G + y, p[1]]; };
  const std = (c, r, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const FL = [
    {k:1,y0:0,y1:5.4,aW:99,aS:99,bS:99,bE:37.32,ch:[[69.67,37.1],[69.67,14.15],[67.2,13.17],[65.68,13.17],[65.68,11.71],[64.17,11.71],[64.17,10.24],[62.65,10.24],[62.65,8.78],[61.14,8.78],[61.14,7.32],[59.62,7.32],[59.62,5.85],[58.11,5.85],[58.11,4.39],[56.59,4.39],[56.59,2.93],[55.08,2.93],[55.08,1.46],[53.56,1.46],[53.56,0],[52.6,0.48],[23.3,0.48],[18.9,0],[18.9,1.46],[17.26,1.46],[17.26,2.93],[15.61,2.93],[15.61,4.39],[13.97,4.39],[13.97,5.86],[12.32,5.86],[12.32,7.32],[10.68,7.32],[10.68,8.79],[9.04,8.79],[9.04,10.25],[7.39,10.25],[7.39,11.71],[5.75,11.71],[5.75,13.18],[4.1,13.18],[4.1,14.64],[2.46,14.64],[2.46,16.11],[0.81,16.11],[0.81,17.57],[-0.83,17.57],[-1.42,19.5],[-2.1,26.8],[-3.37,50.8]],nc:[[22.3,50.8],[25.2,50.8],[25.2,54.2],[37.9,54.2],[37.9,44.9],[67.2,44.9]]},
    {k:2,y0:5.4,y1:9.9,aW:99,aS:99,bS:99,bE:34.35,ch:[[68.53,34.68],[69.58,18.09],[69.35,13.96],[68.87,13.83],[68.99,12.17],[68.34,12.11],[68.34,10.35],[67.22,10.35],[67.22,8.53],[65.97,8.47],[66.03,7.04],[64.81,6.98],[64.81,5.51],[63.65,5.51],[63.59,4.25],[62.33,4.19],[62.33,3.02],[61.08,2.96],[60.84,1.23],[58.59,1.17],[58.52,0.42],[58.56,0.43],[52.97,0.06],[43.9,0.37],[43.35,0.45],[43.27,0.76],[41.47,0.69],[41.35,0.93],[39.64,0.93],[39.58,1.21],[35.64,1.55],[31.7,1.41],[31.64,0.81],[31.56,0.81],[31.2,1.85],[30.73,1.24],[29.85,1.24],[29.79,0.68],[29.64,0.68],[29.58,0.93],[27.11,0.93],[27.05,0.69],[25.39,0.75],[25.26,0.5],[23.58,0.5],[23.52,0.25],[23.3,0.25],[23.23,0.46],[18.27,0.12],[12.58,0.3],[12.52,0.5],[11.05,0.5],[10.99,1.18],[9.64,1.18],[9.58,2.17],[8.21,2.17],[8.15,3.04],[6.92,3.04],[6.86,4.26],[5.55,4.32],[5.49,5.51],[4.28,5.51],[4.28,6.9],[3.02,7.02],[2.96,8.53],[1.81,8.59],[1.87,10.23],[0.93,10.35],[0.93,12.11],[0.12,12.17],[0.12,13.95],[-0.2,14.01],[-0.2,15.74],[-0.42,15.8],[-0.39,17.49],[-0.63,17.62],[-0.8,24.85],[-0.99,24.98]]},
    {k:3,y0:9.9,y1:14.35,aW:41.5,aS:99,bS:99,bE:26.92,ch:[[68.46,27.19],[69.2,14.08],[68.96,14.02],[68.96,12.23],[68.64,12.17],[68.71,10.45],[68.15,10.39],[68.15,8.6],[67.16,8.54],[67.16,7.13],[65.93,7.13],[65.87,5.59],[64.76,5.65],[64.64,4.34],[63.44,4.34],[63.44,3.15],[62.16,3.09],[62.09,2.23],[60.85,2.23],[60.79,1.3],[59.56,1.3],[59.49,0.61],[56.87,0.37],[49.63,0.06],[36.75,0.93],[31.72,0.93],[16.73,0.06],[10.02,0.61],[9.96,1.3],[8.59,1.3],[8.47,2.3],[7.29,2.24],[7.16,3.17],[6.01,3.11],[6.01,4.26],[4.63,4.38],[4.5,5.65],[3.47,5.59],[3.47,6.98],[2.23,7.11],[2.23,8.53],[1.18,8.65],[1.25,10.32],[0.37,10.45],[0.37,12.27],[-0.19,12.27],[-0.19,14.04],[-0.62,14.1],[-0.62,15.8],[-0.94,15.93],[-1.24,19.46],[-0.06,40.02]]},
    {k:4,y0:14.35,y1:18.8,aW:34.2,aS:17.67,bS:17.67,bE:19.65,ch:[[68.53,23.49],[68.84,23.43],[68.84,23.29],[68.53,23.23],[68.53,19.94],[68.96,11.9],[68.85,10.27],[68.58,10.14],[68.64,8.51],[68.09,8.45],[68.09,7],[67.04,7],[67.04,5.51],[65.88,5.51],[65.82,4.26],[64.54,4.19],[64.6,3.04],[63.34,3.04],[63.28,2.12],[62.04,2.19],[61.98,1.18],[60.78,1.18],[60.65,0.48],[54.73,0.24],[54.55,0.06],[22.93,-0.12],[11.98,0.19],[9.02,0.47],[8.95,1.18],[7.6,1.18],[7.54,2.17],[6.29,2.17],[6.23,3.04],[5.08,3.04],[5.08,4.2],[3.86,4.26],[3.92,5.43],[2.66,5.5],[2.66,6.92],[1.6,6.98],[1.54,8.44],[0.69,8.56],[0.76,10.23],[0.01,10.35],[0.07,12.1],[-0.42,12.16],[-0.36,13.82],[-0.68,13.94],[-0.68,15.73],[-0.98,15.79],[-0.44,28.79],[-0.24,28.86],[-0.31,30.84],[0.06,34.62],[0.06,48.44],[-0.19,48.81],[-0.19,49.15],[0.06,49.21]]},
    {k:5,y0:18.8,y1:23.2,aW:26.84,aS:14.95,bS:11.4,bE:14.12,ch:[[68.46,14.37],[68.77,8.64],[68.46,8.58],[68.46,7.1],[67.97,7.04],[67.97,5.64],[66.92,5.64],[66.86,4.38],[65.6,4.26],[65.66,3.16],[64.46,3.16],[64.34,2.24],[63.16,2.3],[63.03,1.3],[61.79,1.3],[61.73,0.61],[57.21,0.43],[57.15,0.06],[15,0.06],[14.94,0.24],[7.98,0.61],[7.91,1.3],[6.61,1.3],[6.48,2.29],[5.38,2.29],[5.32,3.16],[4.13,3.16],[4.01,4.47],[3.03,4.41],[2.96,5.64],[1.92,5.64],[1.92,7.11],[0.99,7.18],[0.99,8.6],[0.31,8.66],[0.31,10.39],[-0.19,10.45],[-0.19,12.23],[-0.5,12.3],[-0.5,14],[-0.8,14.13],[0,28.99]]},
    {k:6,y0:23.2,y1:27.5,aW:23.2,aS:12.14,bS:8.67,bE:8.75,ch:[[68.59,7.07],[68.4,7.01],[68.4,5.6],[67.84,5.48],[67.9,4.4],[67.02,4.4],[66.72,4.1],[66.78,3.1],[65.5,3.1],[65.44,2.23],[64.21,2.23],[64.09,1.25],[62.9,1.31],[62.84,0.61],[60,0.49],[59.94,0],[12.21,0],[12.09,0.3],[6.97,0.61],[6.85,1.3],[5.56,1.3],[5.5,2.23],[4.44,2.23],[4.31,3.17],[3.34,3.11],[3.28,4.4],[2.21,4.4],[2.09,5.64],[1.19,5.64],[1.25,6.97],[0.62,7.09],[0.62,8.51],[0.12,8.63],[0.12,10.38],[-0.31,10.45],[-0.31,12.15],[-0.61,12.27],[0,23.48]]},
    {k:7,y0:27.5,y1:31.9,aW:17.75,aS:9.41,bS:5.95,bE:5.62,ch:[[68.46,45.85],[68.46,4.69],[68.27,4.69],[68.27,3.72],[67.22,3.72],[67.22,2.04],[65.66,2.04],[65.66,0.82],[63.8,0.82],[63.8,0.11],[62.81,0.11],[62.81,0],[9.41,0],[9.41,0.04],[8.29,0.04],[8.29,0.45],[6.08,0.45],[6.08,1.39],[4.05,1.39],[4.05,2.85],[2.36,2.85],[2.36,4.71],[1.11,4.71],[1.11,6.82],[0.35,6.82],[0.35,9.04],[0.03,9.04],[0.03,10.16],[0,10.16]]},
    {k:8,y0:31.9,y1:36.4,aW:12.3,aS:6.69,bS:4.79,bE:4.46,ch:[[68.46,45.85],[68.46,3.78],[67.64,3.78],[67.64,1.84],[65.97,1.84],[65.97,0.53],[63.91,0.53],[63.91,0],[6.69,0],[6.69,0.33],[4.52,0.33],[4.52,1.38],[2.59,1.38],[2.59,3.02],[1.13,3.02],[1.13,5.04],[0.26,5.04],[0.26,7.23],[0,7.23]]},
    {k:9,y0:36.4,y1:40.9,aW:8.67,aS:5.7,bS:3.63,bE:3.14,ch:[[68.46,45.85],[68.46,2.86],[68.08,2.86],[68.08,1.72],[66.2,1.72],[66.2,0.24],[65.01,0.24],[65.01,0],[5.7,0],[5.7,0.15],[4.56,0.15],[4.56,1.18],[2.51,1.18],[2.51,2.88],[0.98,2.88],[0.98,5.01],[0.12,5.01],[0.12,6.16],[0,6.16]]},
    {k:10,y0:40.9,y1:45.4,aW:7.1,aS:4.85,bS:2.81,bE:2.31,ch:[[68.46,2.19],[67.97,2.07],[67.97,1.3],[67.18,1.3],[67.12,0.62],[65.94,0.62],[65.88,0],[4.92,0],[4.8,0.62],[3.62,0.62],[3.5,1.3],[2.54,1.3],[2.54,2.16],[1.55,2.22],[1.55,3.01],[0.88,3.13],[0.94,4.24],[0.38,4.36],[0.44,5.38],[0.06,5.57]]},
    {k:11,y0:45.4,y1:49.9,aW:5.53,aS:4.05,bS:1.65,bE:1.16,ch:[[68.46,45.85],[68.46,1.3],[67.91,1.3],[67.91,0.38],[66.89,0.38],[66.89,0],[4.05,0],[4.05,0.24],[3.01,0.24],[3.01,1.48],[1.28,1.48],[1.28,3.32],[0.19,3.32],[0.19,4.37],[0,4.37]]},
    {k:12,y0:49.9,y1:54.4,aW:4.38,aS:3.3,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[3.3,0],[3.3,0.62],[1.69,0.62],[1.69,1.91],[0.52,1.91],[0.52,3.56],[0,3.56]]},
    {k:13,y0:54.4,y1:58.9,aW:3.06,aS:2.56,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[2.56,0],[2.56,0.3],[1.6,0.3],[1.6,1.78],[0.25,1.78],[0.25,2.76],[0,2.76]]},
    {k:14,y0:58.9,y1:63.4,aW:3.06,aS:1.9,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[1.9,0],[1.9,2.05],[0,2.05]]},
    {k:15,y0:63.4,y1:67.9,aW:2.23,aS:0.99,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[0.99,0],[0.99,0.36],[0.31,0.36],[0.31,1.07],[0,1.07]]},
    {k:16,y0:67.9,y1:72.4,aW:1.16,aS:0.74,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[0.74,0],[0.74,0.8],[0,0.8]]},
    {k:17,y0:72.4,y1:76.9,aW:0,aS:0,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[0,0]]},
    {k:18,y0:76.9,y1:81.4,aW:0,aS:0,bS:0,bE:0,ch:[[68.46,45.85],[68.46,0],[0,0]]}];
  const NCAP = [[0, D], [38.1, D], [38.1, 47.7], [46.3, 47.7], [46.3, 48.3], [63.7, 48.3], [63.7, 45.85]];
  const M = { flat: std(0x6c98cf, .07, { metalness: .72, envMapIntensity: 1.25 }), flatL: night(std(0x6c98cf, .07, { metalness: .6, emissive: 0xffe2b0, emissiveIntensity: 0 })), sp: std(0x5a80b2, .14, { metalness: .65 }),
    cv: std(0x466d8f, .06, { metalness: .78, envMapIntensity: 1 }), cvL: night(std(0x466d8f, .06, { metalness: .65, emissive: 0xffe2b0, emissiveIntensity: 0 })), at: night(std(0x3d5d79, .06, { metalness: .78, envMapIntensity: .9, emissive: 0xc88a48, emissiveIntensity: 0 })),
    fr: std(0x23282c, .45, { metalness: .6 }), mul: std(0x8ea2b6, .35, { metalness: .7 }), sof: std(0x2b3035, .6, { metalness: .3 }), led: std(0x8d9195, .9), nw: std(0xb3b8bb, .7, { metalness: .2 }), nw2: std(0x868d92, .6, { metalness: .35 }) };
  const Gm = {}; for (const k in M) Gm[k] = tbGeo();
  const frac = x => x - Math.floor(x), hash = (a, b, c) => frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
  // 변 a→b(시계방향 = 바깥이 진행 방향 왼쪽) 위 거리 s, 바깥으로 o 만큼 나간 점
  const mkE = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-t[1], t[0]]; return { a, b, L, t, n, at: (s, o = 0) => [a[0] + t[0] * s + n[0] * o, a[1] + t[1] * s + n[1] * o], ax: [U[0] * t[0] + V[0] * t[1], U[1] * t[0] + V[1] * t[1]] }; };
  const quad = (g, p, q, y0, y1) => g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1));
  const post = (g, e, p, y0, y1, ha, hp) => { const w = w2(p[0], p[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, ha, hp); };
  const rail = (g, e, s0, s1, o, y0, y1, hp) => { const m = e.at((s0 + s1) / 2, o), w = w2(m[0], m[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, (s1 - s0) / 2, hp); };
  const cap = (poly, y, mat) => { const sh = new THREE.Shape(poly.map(p => { const w = w2(p[0], p[1]); return new THREE.Vector2(w[0], -w[1]); })), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = G + y; m.receiveShadow = true; grp.add(m); };
  // 격자(MOD)에 맞춘 구간 나누기: 면 좌표 c(s) = c0 + dc * s
  const cuts = (L, c0, dc) => { const out = [0]; const cA = c0, cB = c0 + dc * L, lo = Math.min(cA, cB), hi = Math.max(cA, cB); for (let j = Math.ceil(lo / MOD - 1e-6); j * MOD < hi; j++) { const s = (j * MOD - c0) / dc; if (s > .45 && s < L - .45) out.push(s); } out.sort((x, y) => x - y); out.push(L); return out; };
  const polys = [];
  for (const F of FL) { const k = F.k, y0 = F.y0, y1 = F.y1, ch = F.ch.map(p => p.slice());
    let gl, nc;
    if (F.nc) { gl = ch; nc = [ch[ch.length - 1]].concat(F.nc, [ch[0]]); }
    else { const e0 = [ch[0][0], 45.85], e1 = [ch[ch.length - 1][0], D]; gl = [e0].concat(ch, [e1]); nc = [e1].concat(NCAP, [e0]); }
    const poly = gl.concat(nc.slice(1, -1)); polys.push(poly);
    const gM = k <= 5 ? Gm.at : Gm.cv, band = k === 1 ? .0 : .35;
    for (let i = 0; i < gl.length - 1; i++) { const a = gl[i], b = gl[i + 1]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .08) continue; const e = mkE(a, b), um = (a[0] + b[0]) / 2, vm = (a[1] + b[1]) / 2;
      const face = e.n[0] > .7 ? 'E' : e.n[1] < -.7 ? 'S' : e.n[0] < -.7 ? 'W' : 'X';
      const flat = k > 1 && ((face === 'E' && vm >= F.bE - .01 && um > W - .45) || (face === 'S' && um >= F.aS - .01 && um <= W - F.bS + .01 && vm < .45) || (face === 'W' && vm >= F.aW - .01 && um < .45));
      const c0 = face === 'S' ? a[0] : a[1], dc = face === 'S' ? e.t[0] : e.t[1], fid = face === 'E' ? 1 : face === 'S' ? 2 : 3;
      if (flat) { const cs = cuts(e.L, c0, dc);
        for (let j = 0; j < cs.length - 1; j++) { const p = e.at(cs[j]), q = e.at(cs[j + 1]), mi = Math.round((c0 + dc * (cs[j] + cs[j + 1]) / 2) / MOD);
          quad(Gm.sp, p, q, y0, y0 + .85); quad(hash(k, mi, fid) < .16 ? Gm.flatL : Gm.flat, p, q, y0 + .85, y1);
          if (j > 0) post(Gm.mul, e, e.at(cs[j], .03), y0, y1, .028, .05); }
        rail(Gm.fr, e, 0, e.L, .03, y0 - .06, y0 + .06, .05);
      } else if (e.L >= 2.6 && face !== 'X') { // 깎인 구역의 곧은 부분: 한 칸씩 비스듬히 튀어나온 톱니(모서리에 가까울수록 깊게), 층마다 반 칸 어긋남
        const ph = k % 2 ? MOD / 2 : 0, cs = cuts(e.L, c0 - ph, dc), east = um > W / 2, toB = face === 'S' ? (east ? dc > 0 : dc < 0) : dc < 0, zone = Math.min(40, face === 'W' ? F.aW : face === 'E' ? F.bE : east ? F.bS : F.aS);
        for (let j = 0; j < cs.length - 1; j++) { const s0 = cs[j], s1 = cs[j + 1], cm = c0 + dc * (s0 + s1) / 2, dist = face === 'S' ? (east ? W - cm : cm) : cm, wgt = Math.max(0, Math.min(1, 1 - dist / zone)), dp = k === 1 ? 0 : .15 + .7 * wgt, mi = Math.round((cm - ph) / MOD), g = k > 5 && hash(k, mi, fid + 5) < .16 ? Gm.cvL : gM;
          const p = e.at(s0, toB ? 0 : dp), q = e.at(s1, toB ? dp : 0), r0 = e.at(toB ? s1 : s0, 0), tip = toB ? q : p;
          if (band) quad(Gm.fr, p, q, y0, y0 + band); quad(g, p, q, y0 + band, y1);
          if (dp > 0) { quad(Gm.fr, tip, r0, y0, y1); const o = toB ? p : q; for (const y of [y0 + .01, y1 - .01]) Gm.fr.quad(P3(o[0], o[1], y), P3(tip[0], tip[1], y), P3(r0[0], r0[1], y), P3(r0[0], r0[1], y)); }
          post(Gm.fr, e, tip, y0, y1, .05, .05); }
      } else { const g = k > 5 && hash(k, i, 9) < .16 ? Gm.cvL : gM; if (band) quad(Gm.fr, a, b, y0, y0 + band); quad(g, a, b, y0 + band, y1); post(Gm.fr, e, e.at(e.L, .0), y0, y1, .06, .06); }
    }
    for (let i = 0; i < nc.length - 1; i++) { const a = nc[i], b = nc[i + 1]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .08) continue; const e = mkE(a, b), core = Math.min(a[0], b[0]) > 24 && Math.max(a[0], b[0]) < 47 && Math.max(a[1], b[1]) > 47;
      quad(core ? Gm.nw2 : Gm.nw, a, b, y0, y1); if (e.L > 3) rail(Gm.fr, e, 0, e.L, .03, y0 - .05, y0 + .05, .04); }
    if (k > 1) cap(poly, y0, M.sof); cap(poly, y1 - .04, M.led);
  }
  // 옥상: 2단 유리 스크린(아래 단은 무늬 유리) + 塔屋 + 나무
  { const top = FL[FL.length - 1], Y0 = top.y1, Y1 = 87.5, Ym = Y0 + 3.0, P = polys[polys.length - 1];
    const tg = new THREE.MeshStandardMaterial({ color: 0xa9cdea, roughness: .05, metalness: .3, transparent: true, opacity: .3, depthWrite: false, side: THREE.DoubleSide }), tg2 = new THREE.MeshStandardMaterial({ color: 0xb9d2e6, roughness: .2, metalness: .3, transparent: true, opacity: .55, depthWrite: false, side: THREE.DoubleSide });
    const g1 = tbGeo(), g2 = tbGeo();
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .08) continue; const e = mkE(a, b), north = e.n[1] > .7 || (a[1] > 45.8 && b[1] > 45.8);
      if (north) { quad(Gm.nw, a, b, Y0, Y0 + 2.2); continue; }
      const face = e.n[0] > .7 ? 'E' : e.n[1] < -.7 ? 'S' : 'W', c0 = face === 'S' ? a[0] : a[1], dc = face === 'S' ? e.t[0] : e.t[1], cs = cuts(e.L, c0, dc);
      quad(g2, a, b, Y0, Ym); quad(g1, a, b, Ym, Y1);
      for (let j = 0; j < cs.length; j++) post(Gm.mul, e, e.at(cs[j], .0), Y0, Y1, .035, .07);
      for (const y of [Y0, Ym, Y1]) rail(Gm.mul, e, 0, e.L, 0, y - .07, y + .07, .07); }
    for (const [g, m] of [[g1, tg], [g2, tg2]]) { const me = g.mesh(m, false); if (me) { me.renderOrder = 3; grp.add(me); } }
    const ph = [[27, 29], [39, 29], [39, 52], [27, 52]]; for (let i = 0; i < 4; i++) quad(Gm.nw, ph[i], ph[(i + 1) % 4], Y0, 88.2); cap(ph, 88.2, M.led);
    const tr = []; for (let u = 5; u < 64; u += 7.3) tr.push([u, 4.2]); for (let v = 11; v < 46; v += 7.3) tr.push([4.2, v]); for (let v = 11; v < 40; v += 9.5) tr.push([W - 4.2, v]);
    const lf = [], lfM = std(0x4c7436, 1), tk = tbGeo(); tr.forEach(([u, v], i) => { const w = w2(u, v), h = 2.6 + (i % 3) * .4; tk.box(w[0], w[1], G + Y0, G + Y0 + h, [1, 0], .09, .09); lf.push([w[0], G + Y0 + h + .7, w[1], 1.5 + (i % 2) * .25, .95]); lf.push([w[0] + .5, G + Y0 + h + 1.7, w[1] - .3, 1.0, .9]); });
    const tm = tk.mesh(std(0x5a4632, .9)); if (tm) grp.add(tm); const lm = tbShrubs(lf, lfM); if (lm) grp.add(lm); }
  // 2층 연결 통로(Ⅰ 방향) — 위치는 2층 평면도, 생김새는 추정(유리 통로)
  { const q = [[6.8, D - .1], [12.6, D - .1], [12.6, D + 1.95], [6.8, D + 1.95]]; for (const i of [1, 3]) { quad(Gm.cv, q[i], q[(i + 1) % 4], 5.75, 9.6); quad(Gm.fr, q[i], q[(i + 1) % 4], 5.4, 5.75); quad(Gm.fr, q[i], q[(i + 1) % 4], 9.6, 9.9); } cap(q, 5.4, M.sof); cap(q, 9.9, M.led); }
  // 광장: 부지 포장(OSM 부지 경계) + 1층 평면도의 화분 5곳
  { const SITE = [[571.1, -44.4], [554.1, -96.2], [486.3, -77.1], [484.1, -74.8], [499.8, -30.3], [525.9, -38.1], [528.2, -31.8]]; kgFlat(grp, SITE, std(0xb7b4ac, .9), .04, 3);
    const stone = std(0x8f8d88, .85), lf = [], tk = tbGeo();
    [[1.3, 5.4], [5.4, 1.45], [69.2, 6.35], [65.3, 1.95], [69.2, 1.95]].forEach(([u, v], i) => { const w = w2(u, v), o = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, .5, 6), stone); o.position.set(w[0], G + .29, w[1]); o.castShadow = o.receiveShadow = true; grp.add(o); addCollider(w[0], w[1], 1.4);
      const h = 3.2 + (i % 2) * .5; tk.box(w[0], w[1], G + .5, G + .5 + h, [1, 0], .1, .1); lf.push([w[0], G + h + 1.4, w[1], 1.7, .95], [w[0] + .5, G + h + 2.5, w[1] + .3, 1.15, .9]); });
    const tm = tk.mesh(std(0x5a4632, .9)); if (tm) grp.add(tm); const lm = tbShrubs(lf, std(0x55803a, 1)); if (lm) grp.add(lm); }
  for (const k in Gm) { const m = Gm[k].mesh(M[k]); if (m) grp.add(m); }
  // 충돌: 6층 외곽(탑 몸통)
  { const P = polys[5].map(p => w2(p[0], p[1])), c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
}

function buildTBC1() {
  // 天神ビジネスセンター(Ⅰ) — 天神1-10-20, 2021-09 준공, 지상 19층·지하 2층·塔屋 2층, 높이 89.525m, 건축면적 3,234.55㎡ (福岡地所 보도자료 2021-10-04). 디자인 重松象平/OMA
  //  평면·위치: PLATEAU 福岡市 측량 외곽(bldg_ec90d85c — L자, 동쪽 반이 남으로 5.4m 더 나옴, 옥상 86.7m·塔屋 89.2~89.9m). 공개 도면은 없음
  //  형태: 공식 준공 사진(楠瀬友将, ArchDaily 'Tenjin Business Center / OMA') — 북면 정면 고해상 사진에서 한 칸(1.83m)·한 층 단위로 읽음
  //   · 층: 1층 약 7.35m + 18개층 × 약 4.15m = 유리면 꼭대기 약 82m (사진 실측. 86.7m는 안쪽으로 물러난 옥상 설비 가림벽으로 봄)
  //   · 북서 아래 모서리(明治通り×因幡町通り 입구 광장): 한 칸씩 물러나는 계단형 — 북면 기준 1~2층 9칸, 3~4층 6칸, 5층 4칸, 6층 3칸, 7~8층 2칸, 9~10층 1칸
  //   · 북동 위 모서리(테라스): 북면 기준 5층 1.4m → 6~7층 2.7m → 8~10층 6.2m → 11~12층 9.9m → 13~14층 13.5m → 15~16층 18.9m → 17~18층 24.2m → 19층 31.6m
  //   · 위쪽 상자 세 개가 조금씩 어긋남: 13~14층은 0.4~0.55m 튀어나오고, 15~16층은 북면이 약 1.9m, 17~19층은 약 3.2m 물러남(북서 상공 사진의 모서리 어긋남으로 잼)(칸 너비도 위로 갈수록 좁음: 1.74m·1.66m)
  //  추정: 서면·동면 쪽 깎임 폭(북서는 북면과 같게, 북동은 북면 폭의 0.55배 — 정면 사진의 원근과 PLATEAU 옥상 외곽 사이 값), 계단 한 단의 크기, 동면·남면의 상자 어긋남(없는 것으로), 남면(Ⅱ와 1.9m 떨어진 뒷면) 전체
  const G = groundY, grp = new THREE.Group(); grp.name = 'FK_TBC1'; scene.add(grp);
  const O = [575.7, -38.9], U = [-.9716, .2368], V = [.2368, .9716], UE = 67.75, VN0 = 42.95, MOD = 1.83, F1H = 7.35, FH = 4.15, NF = 19;
  const w2 = (u, v) => [O[0] + U[0] * u + V[0] * v, O[1] + U[1] * u + V[1] * v], P3 = (u, v, y) => { const p = w2(u, v); return [p[0], G + y, p[1]]; };
  const std = (c, r, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const M = { gl: std(0x6a97cf, .07, { metalness: .72, envMapIntensity: 1.25 }), glL: night(std(0x6a97cf, .07, { metalness: .6, emissive: 0xffe2b0, emissiveIntensity: 0 })),
    px: std(0x5b8fc9, .05, { metalness: .78, envMapIntensity: 1.3 }), pxL: night(std(0x4f7290, .06, { metalness: .7, emissive: 0xd9a05c, emissiveIntensity: 0 })),
    fin: std(0xaab4bf, .35, { metalness: .75 }), fr: std(0x2a3036, .45, { metalness: .6 }), sof: night(std(0x8d949b, .6, { metalness: .3, emissive: 0x6e5430, emissiveIntensity: 0 })), led: std(0x8d9195, .9), bk: std(0xa9afb4, .7, { metalness: .25 }) };
  const Gm = {}; for (const k in M) Gm[k] = tbGeo();
  const frac = x => x - Math.floor(x), hash = (a, b, c) => frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
  const mkE = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n = [-t[1], t[0]]; return { a, b, L, t, n, at: (s, o = 0) => [a[0] + t[0] * s + n[0] * o, a[1] + t[1] * s + n[1] * o], ax: [U[0] * t[0] + V[0] * t[1], U[1] * t[0] + V[1] * t[1]] }; };
  const quad = (g, p, q, y0, y1) => g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1));
  const post = (g, e, p, y0, y1, ha, hp) => { const w = w2(p[0], p[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, ha, hp); };
  const rail = (g, e, s0, s1, o, y0, y1, hp) => { const m = e.at((s0 + s1) / 2, o), w = w2(m[0], m[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, (s1 - s0) / 2, hp); };
  const cap = (poly, y, mat) => { const sh = new THREE.Shape(poly.map(p => { const w = w2(p[0], p[1]); return new THREE.Vector2(w[0], -w[1]); })), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = G + y; m.receiveShadow = true; grp.add(m); };
  const nwK = k => k <= 2 ? 9 : k <= 4 ? 6 : k === 5 ? 4 : k === 6 ? 3 : k <= 8 ? 2 : k <= 10 ? 1 : 0;                       // 북서 깎임(칸)
  const neN = k => k < 5 ? 0 : k === 5 ? 1.42 : k <= 7 ? 2.66 : k <= 10 ? 6.2 : k <= 12 ? 9.86 : k <= 14 ? 13.85 : k <= 16 ? 18.9 : k <= 18 ? 24.2 : 31.6;  // 북동 깎임(m, 북면)
  const oN = k => k >= 17 ? -3.2 : k >= 15 ? -1.9 : k >= 13 ? .4 : 0, oW = k => k >= 13 ? .55 : 0, modOf = k => k >= 17 ? 1.66 : k >= 15 ? 1.74 : MOD;
  // 둥근 모서리(초타원)를 같은 호 길이로 끊은 점들: (R1, 0) → (0, R2) 방향 [중심에서의 거리]
  const arcPts = (R1, R2, step, ph) => { const N = 200, pts = []; for (let j = 0; j <= N; j++) { const a = j / N * Math.PI / 2; pts.push([R1 * Math.cos(a), R2 * Math.sin(a)]); } const d = [0]; for (let j = 1; j <= N; j++) d.push(d[j - 1] + Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]));
    const T = d[N], n = Math.max(1, Math.round(T / step)), s = T / n, marks = [0]; for (let i = ph ? 0 : 1; i < n; i++) { const m = (i + (ph ? .5 : 0)) * s; if (m > .6 && m < T - .6) marks.push(m); } marks.push(T);
    let j = 0; return marks.map(m => { while (j < N - 1 && d[j + 1] < m) j++; const t = (m - d[j]) / ((d[j + 1] - d[j]) || 1); return [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t]; }); };
  const polys = [], tops = [];
  for (let k = 1; k <= NF; k++) { const y0 = k === 1 ? 0 : F1H + (k - 2) * FH, y1 = k === 1 ? F1H : y0 + FH, uW = .55 - oW(k), vN = VN0 + oN(k), kk = nwK(k), n = neN(k), md = modOf(k);
    // 시계방향: 북서 → (북면) → 북동 → (동면) → 남동 → 남쪽 턱 → 남서 → (서면). [u, v, 종류] — 종류는 그 점에서 시작하는 변: 'f' 핀 유리, 'p' 픽셀(맑은 유리), 'b' 뒷면
    const P = [];
    if (kk) { for (let i = 0; i < kk; i++) { P.push([uW + i * MOD, vN - (kk - i) * MOD, 'p']); P.push([uW + (i + 1) * MOD, vN - (kk - i) * MOD, 'p']); } P.push([uW + kk * MOD, vN, 'f']); } else P.push([uW, vN, 'f']);
    if (n > 1) { const e = Math.max(1.4, .55 * n + oN(k)), env = arcPts(n, e, 3.3, (k >> 1) % 2).map(([a, b]) => [UE - n + a, vN - e + b]).reverse();   // (UE-n, vN) → (UE, vN-e), 바깥 모서리가 곡선 위
      P.push([env[0][0], env[0][1], 'p']); for (let i = 0; i < env.length - 1; i++) { P.push([env[i][0], env[i + 1][1], 'p']); P.push([env[i + 1][0], env[i + 1][1], i === env.length - 2 ? 'f' : 'p']); } }
    else P.push([UE, vN, 'f']);
    P.push([UE, -5.4, 'b'], [46.1, -5.4, 'b'], [46.1, 0, 'b'], [uW, 0, 'f']);
    const poly = P.map(p => [p[0], p[1]]); polys.push(poly);
    const lit = k <= 6;
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ty = a[2]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) < .08) continue; const e = mkE(a, b);
      if (ty === 'b') { quad(Gm.bk, a, b, y0, y1); continue; }
      if (ty === 'p') { const nn = Math.max(1, Math.round(e.L / 1.9)), nw = a[0] < 30; for (let j = 0; j < nn; j++) { const p = e.at(e.L * j / nn), q = e.at(e.L * (j + 1) / nn); quad(nw && lit ? Gm.pxL : hash(k, i, j) < .15 ? Gm.glL : Gm.px, p, q, y0 + .3, y1); quad(Gm.fr, p, q, y0, y0 + .3); if (j) post(Gm.fr, e, e.at(e.L * j / nn, .02), y0, y1, .03, .05); }
        post(Gm.fr, e, e.at(e.L, 0), y0, y1, .06, .06); continue; }
      // 핀 유리면: 칸마다 유리 + 은색 세로 핀, 층마다 은색 가로 띠
      const face = e.n[1] > .7 ? 0 : e.n[0] > .7 ? 1 : 3, nn = Math.max(1, Math.round(e.L / md)), w = e.L / nn, top = k === 1 ? .6 : .32;
      for (let j = 0; j < nn; j++) { const p = e.at(w * j), q = e.at(w * (j + 1)); quad(k > 1 && hash(k, j, face) < .16 ? Gm.glL : Gm.gl, p, q, y0, y1 - top); post(Gm.fin, e, e.at(w * j, .16), y0, y1, .075, .19); }
      post(Gm.fin, e, e.at(e.L, .16), y0, y1, .075, .19); rail(Gm.fin, e, 0, e.L, .1, y1 - top, y1, .13);
    }
    if (k > 1) cap(poly, y0, M.sof); cap(poly, y1 - .04, M.led);
    tops.push({ P, y1, n, k });
  }
  // 테라스 유리 난간: 윗층이 더 깎여 바닥이 드러나는 층의 계단 변 위
  { const tg = new THREE.MeshStandardMaterial({ color: 0xa9cdea, roughness: .05, metalness: .3, transparent: true, opacity: .32, depthWrite: false, side: THREE.DoubleSide }), g = tbGeo();
    const inP = (u, v, Q) => { let c = false; for (let i = 0, j = Q.length - 1; i < Q.length; j = i++) { const a = Q[i], b = Q[j]; if ((a[1] > v) !== (b[1] > v) && u < (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
    for (const t of tops) { const up = t.k < NF ? polys[t.k] : null; for (let i = 0; i < t.P.length; i++) { const a = t.P[i], b = t.P[(i + 1) % t.P.length]; if (a[2] === 'b' || Math.hypot(b[0] - a[0], b[1] - a[1]) < .08) continue; const e = mkE(a, b), nn = Math.max(1, Math.round(e.L / 1.83));
        for (let j = 0; j < nn; j++) { const m = e.at(e.L * (j + .5) / nn, -.7); if (up && inP(m[0], m[1], up)) continue; quad(g, e.at(e.L * j / nn), e.at(e.L * (j + 1) / nn), t.y1, t.y1 + 1.4); } } }
    const me = g.mesh(tg, false); if (me) { me.renderOrder = 3; grp.add(me); } }
  // 옥상: 물러난 설비 가림벽(86.7m) + 塔屋 3동(PLATEAU 위치·높이)
  { const YT = F1H + 18 * FH, sc = [[8, 3], [58, 3], [58, 33], [8, 33]]; for (let i = 0; i < 4; i++) quad(Gm.bk, sc[(i + 1) % 4], sc[i], YT, 86.7); cap(sc, 86.7, M.led);
    const bx = tbGeo(); for (const [q, h] of [[[[518.3, -7.7], [527.3, -10.7], [522.5, -28.4], [513.2, -26]], 89.9], [[[533.5, -5.4], [550.3, -9.3], [547.2, -21.6], [530.3, -17.6]], 89.2], [[[548.4, -25.2], [555.3, -26.7], [553.4, -33.5], [546.6, -31.8]], 89.5]]) { for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; bx.quad([a[0], G + 86.7, a[1]], [b[0], G + 86.7, b[1]], [b[0], G + h, b[1]], [a[0], G + h, a[1]]); } bx.quad([q[0][0], G + h, q[0][1]], [q[1][0], G + h, q[1][1]], [q[2][0], G + h, q[2][1]], [q[3][0], G + h, q[3][1]]); }
    const m = bx.mesh(M.bk); if (m) grp.add(m);
    // 북동 테라스 식재(공식 설명: 테넌트용 녹화 테라스)
    const lf = []; for (const t of tops) { if (t.k < 12 || t.k === NF || neN(t.k + 1) <= t.n) continue; const n2 = neN(t.k + 1); for (let s = t.n + 1.5; s < n2 - 1; s += 3.4) { const w = w2(UE - s, VN0 + oN(t.k) - 1.6); lf.push([w[0], G + t.y1 + .55, w[1], .75, .8]); } }
    const lm = tbShrubs(lf, std(0x4c7436, 1)); if (lm) grp.add(lm); }
  for (const k in Gm) { const m = Gm[k].mesh(M[k]); if (m) grp.add(m); }
  { const P = polys[10].map(p => w2(p[0], p[1])), c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
}

// ONE FUKUOKA BLDG. — 2026-12 다시 제작 (이전: 지도 외곽선을 밀어 올린 기둥 + 유리 사진 한 장, tenjin.glb 안의 one_* 조각)
function buildOneFk() {
  // ONE FUKUOKA BLDG. — 天神1-11-1, 2024-12 준공·2025-04 개업, 지상 19층·지하 4층, 軒高 90.56m·最高 96.34m. 외장 디자인 KPF, 기본설계 日建設計, 실시설계 鹿島
  //  치수: 日建設計 공식 도면(Archinect 게재)에서 직접 읽음
  //   · 남북 단면도 층고(mm): 1층 6,200 / 2·3층 4,500 / 4층 4,850 / 5층 7,550 / 6층 5,700 / 7층 4,300 / 8~16층 4,250 / 17층 4,950 / 18층 4,000 / 19층 4,250 / 軒高 +920 / 塔屋 5,780
  //   · 14층 평면도 기둥 간격: 남북 X1a–1.2–X1–6.0–(7.2×11)–6.0–X14–1.2–X14b = 93.6m, 동서 1.2+6.0+(7.2×7)+6.0+1.2 = 64.8m → 타워는 93.6×64.8m 직사각형(긴 변 13칸·짧은 변 9칸)
  //   · 1층·6층 평면도: 저층부(1~5층)는 도로 경계를 따라 기둥 줄보다 약 4.5° 틀어진 평행사변형 — 서쪽(渡辺通り)은 북으로 갈수록, 동쪽(因幡町通り)은 남으로 갈수록 타워보다 넓음. 북서 모서리(天神交差点)가 広場A
  //   · 위치: OSM 건물 외곽(95.2×65.3m 직사각형)의 중심·방향에 도면의 기둥 줄을 맞춤
  //  외관: KPF 공식 사진(서면 정면·입구·야간 모서리) + 사용자 제공 사진 5장
  //   · 검은 틀: 한 칸 7.2m × 2개 층. 칸 안은 층마다 창 2조, 위아래 층의 가는 창살이 어긋남. 일부 칸은 반 칸이 루버(設備バルコニー)
  //   · 18~19층(호텔): 틀 뒤로 물러난 2개 층 높이 로지아, 구리색 천장·기둥 안쪽
  //   · 서면 북쪽 절반: 1~2층 점포(입구 오른쪽 흰 석재 2층 문틀), 3~4층 유리, 5층 높은 유리, 6~7층은 틀 뒤 식재 테라스 + 양 끝 유리 상자. 2칸 폭 입구는 5층 바닥 높이까지 뚫리고 구리색 벽·천장
  //   · 북서 모서리: 땅에서 뚫린 광장, 북쪽을 보는 벽에 매화 장식 벽면 녹화, 서쪽을 보는 면에 건물명 보, 6~7층은 밝은 틀의 유리 상자가 모서리를 감쌈
  //  추정: 동면·남면(사진 없음 — 서·북면과 같은 틀로 봄), 광장·입구가 뚫린 높이와 깊이, 저층부 층별 유리 구성의 세부, 루버 칸의 위치, 塔屋 크기, 테라스 식재 배치
  const G = groundY, grp = new THREE.Group(); grp.name = 'FK_ONEFK'; scene.add(grp);
  const C = [622.5, -61.5], S = [.2524, .9676], T = [.9676, -.2524];
  const w2 = (s, t) => [C[0] + S[0] * (s - 45.6) + T[0] * (t - 31.2), C[1] + S[1] * (s - 45.6) + T[1] * (t - 31.2)], P3 = (s, t, y) => { const p = w2(s, t); return [p[0], G + y, p[1]]; };
  const FL = [0, 0, 6.2, 10.7, 15.2, 20.05, 27.6, 33.3, 37.6, 41.85, 46.1, 50.35, 54.6, 58.85, 63.1, 67.35, 71.6, 75.85, 80.8, 84.8, 89.05];   // FL[n] = n층 바닥
  const tw = s => 64.4 + .072 * s, te = s => -10.8 + .087 * s, PN = 94.4, PA = 84, PB = 50.4, YA = FL[4], TOP = 88.9;
  const BS = [-1.2, 6, 13.2, 20.4, 27.6, 34.8, 42, 49.2, 56.4, 63.6, 70.8, 78, 85.2, 92.4], BT = [-1.2, 6, 13.2, 20.4, 27.6, 34.8, 42, 49.2, 56.4, 63.6];
  const std = (c, r, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const frac = x => x - Math.floor(x), hash = (a, b, c = 0) => frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
  const M = { fr: std(0x2b2d2f, .5, { metalness: .55 }), gl: std(0x4e6578, .08, { metalness: .8, envMapIntensity: 1.15 }), glB: std(0x98a4ab, .4, { metalness: .25 }), glL: night(std(0x4e6578, .1, { metalness: .6, emissive: 0xffe2b0, emissiveIntensity: 0 })),
    pg: std(0x5d7384, .07, { metalness: .72, envMapIntensity: 1.2 }), pgL: night(std(0x586a75, .1, { metalness: .5, emissive: 0xe2b577, emissiveIntensity: 0 })),
    bx: std(0x6f8fa3, .06, { metalness: .68, envMapIntensity: 1.2 }), bxL: night(std(0x6f8fa3, .08, { metalness: .5, emissive: 0xffe4bd, emissiveIntensity: 0 })), bf: std(0xd5d9db, .4, { metalness: .5 }),
    lv: std(0x3b3e41, .7, { metalness: .4 }), cu: night(std(0x6b4127, .7, { metalness: .15, emissive: 0x5a3015, emissiveIntensity: 0 })), st: std(0xe5e1d7, .75), dk: std(0x1d1f21, .7), deck: std(0x8b8b87, .9), roof: std(0x38393b, .9),
    grn: std(0x33552a, 1), wh: std(0xf2f1ec, .55) };
  const Gm = {}; for (const k in M) Gm[k] = tbGeo(); let signW = null, signA = null; const ter = [];
  const seg = (a, b, out) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; let n = [t[1], -t[0]]; if (n[0] * out[0] + n[1] * out[1] < 0) n = [-n[0], -n[1]];
    return { a, b, L, t, n, at: (d, o = 0) => [a[0] + t[0] * d + n[0] * o, a[1] + t[1] * d + n[1] * o], ax: [S[0] * t[0] + T[0] * t[1], S[1] * t[0] + T[1] * t[1]] }; };
  const quad = (g, p, q, y0, y1) => g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1));
  const quad4 = (g, a, b, c, d) => g.quad(P3(...a), P3(...b), P3(...c), P3(...d));
  const bar = (g, e, d0, d1, o, y0, y1, hp) => { const m = e.at((d0 + d1) / 2, o), w = w2(m[0], m[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, (d1 - d0) / 2, hp); };
  const cap = (poly, y, mat) => { const sh = new THREE.Shape(poly.map(p => { const w = w2(p[0], p[1]); return new THREE.Vector2(w[0], -w[1]); })), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = G + y; m.receiveShadow = true; grp.add(m); };
  const pier = (e, d, y0, y1, ha = .32, hp = .34, o = .04) => bar(Gm.fr, e, d - ha, d + ha, o, y0, y1, hp);
  const beam = (e, d0, d1, y, o = .04, hp = .34) => bar(Gm.fr, e, d0, d1, o, y - .3, y + .25, hp);

  // ── 타워(6층 바닥~옥상): 7.2m × 2개 층 틀, 칸 안은 층마다 창 2조 ──
  const cell = (e, d0, d1, y0, y1, k, b, louv, frameTop) => { const m = (d0 + d1) / 2, stg = k % 2 ? .45 : -.45;
    for (const [a, c, h] of [[d0, m, 0], [m, d1, 1]]) { const lvr = louv && h === 0, r = hash(k, b * 2 + h, e.a[0] * 1.7 + e.a[1]); quad(lvr ? Gm.lv : r < .15 ? Gm.glB : r < .36 ? Gm.glL : Gm.gl, e.at(a, -.35), e.at(c, -.35), y0, y1);
      if (lvr) { for (let yy = y0 + .45; yy < y1 - .3; yy += .5) bar(Gm.fr, e, a + .25, c - .25, -.3, yy - .05, yy + .05, .04); } else { const q = (a + c) / 2 + stg; bar(Gm.fr, e, q - .04, q + .04, -.3, y0, y1, .05); } }
    bar(Gm.fr, e, m - .16, m + .16, -.12, y0, y1, .22); if (!frameTop) bar(Gm.fr, e, d0, d1, -.18, y1 - .12, y1 + .12, .17); };
  const tower = (a, b, out, marks, isLong) => { const e = seg(a, b, out), n = marks.length - 1, dOf = i => marks[i] - marks[0];
    for (let i = 0; i <= n; i++) pier(e, dOf(i) + (i === 0 ? .32 : i === n ? -.32 : 0), FL[6], TOP);
    for (const k of [6, 8, 10, 12, 14, 16, 18]) beam(e, 0, e.L, FL[k]);
    for (let i = 0; i < n; i++) { const d0 = dOf(i) + (i === 0 ? .64 : .32), d1 = dOf(i + 1) - (i === n - 1 ? .64 : .32), mid = (d0 + d1) / 2, louv = isLong ? (i === 3 || i === 9) : (i === 2 || i === 6);
      quad(hash(i, 6, a[0] + a[1]) < .5 ? Gm.pgL : Gm.pg, e.at(d0, -.35), e.at(d1, -.35), FL[6], FL[8]); bar(Gm.fr, e, d0, d1, -.2, FL[7] - .1, FL[7] + .1, .15); bar(Gm.fr, e, mid - .07, mid + .07, -.22, FL[6], FL[8], .13);   // 6~7층 스카이로비
      for (let k = 8; k <= 17; k++) cell(e, d0, d1, FL[k], FL[k + 1], k, i, louv, k % 2 === 1);
      // 18~19층 로지아: 물러난 유리, 구리색 천장·기둥 안쪽
      quad(hash(i, 18, a[0] - a[1]) < .5 ? Gm.glL : Gm.gl, e.at(d0 - .32, -2.6), e.at(d1 + .32, -2.6), FL[18], TOP);
      quad4(Gm.cu, [...e.at(d0, .3), TOP - .06], [...e.at(d1, .3), TOP - .06], [...e.at(d1, -2.6), TOP - .06], [...e.at(d0, -2.6), TOP - .06]);
      for (const [d, sg] of [[d0, 1], [d1, -1]]) { bar(Gm.fr, e, Math.min(d, d + sg * .2), Math.max(d, d + sg * .2), .04, FL[18], TOP, .34); quad(Gm.cu, e.at(d + sg * .27, .2), e.at(d + sg * .27, -2.6), FL[18] + .3, TOP - .06); }
      quad4(Gm.dk, [...e.at(d0, .3), FL[18] + .27], [...e.at(d1, .3), FL[18] + .27], [...e.at(d1, -2.6), FL[18] + .27], [...e.at(d0, -2.6), FL[18] + .27]);
      bar(Gm.fr, e, d0, d1, -2.5, FL[19] - .15, FL[19] + .15, .08); }
    bar(Gm.fr, e, -.1, e.L + .1, -.08, TOP, 90.0, .5); };
  tower([BS[0], BT[9]], [BS[13], BT[9]], [0, 1], BS, true); tower([BS[0], BT[0]], [BS[13], BT[0]], [0, -1], BS, true);
  tower([BS[13], BT[0]], [BS[13], BT[9]], [1, 0], BT, false); tower([BS[0], BT[0]], [BS[0], BT[9]], [-1, 0], BT, false);
  cap([[BS[0], BT[0]], [BS[13], BT[0]], [BS[13], BT[9]], [BS[0], BT[9]]], 90.0, M.roof);
  { const w = w2(45.6, 31.2); Gm.lv.box(w[0], w[1], G + 90, G + 95.75, S, 36, 21); Gm.fr.box(w[0], w[1], G + 95.75, G + 95.95, S, 36.3, 21.3); }   // 塔屋

  // ── 저층부(1~5층): 도로를 따르는 평행사변형, 층 묶음마다 검은 틀 ──
  const pod = (a, b, out, marks, o = {}) => { const e = seg(a, b, out), y0 = o.y0 || 0;
    marks.forEach((d, i) => pier(e, d + (i === 0 ? .3 : i === marks.length - 1 ? -.3 : 0), o.pierY ? o.pierY(i) : y0, FL[6], .3, .3));
    for (const k of [3, 5, 6]) if (FL[k] > y0 + .5) beam(e, 0, e.L, FL[k], .04, .3);
    for (let i = 0; i < marks.length - 1; i++) { const d0 = marks[i] + (i === 0 ? .6 : .3), d1 = marks[i + 1] - (i === marks.length - 2 ? .6 : .3), mid = (d0 + d1) / 2, h = x => hash(i, x, a[0] * 3.1 + a[1]), vd = o.voidBay && o.voidBay(i), kind = o.kind ? o.kind(i) : ''; if (d1 - d0 < .8) continue;
      if (!vd && y0 < 1) { if (kind === 'car') { quad(Gm.dk, e.at(d0, -1.2), e.at(d1, -1.2), 0, 4.4); quad(Gm.fr, e.at(d0, -.3), e.at(d1, -.3), 4.4, FL[2]); }
        else { quad(h(1) < .78 ? Gm.pgL : Gm.pg, e.at(d0, -.3), e.at(d1, -.3), .12, FL[2] - .15); bar(Gm.fr, e, d0, d1, .3, 4.45, 4.68, .6); bar(Gm.fr, e, mid - .05, mid + .05, -.24, 4.68, FL[2], .08); }
        quad(h(2) < .6 ? Gm.pgL : Gm.pg, e.at(d0, -.3), e.at(d1, -.3), FL[2] + .15, FL[3]); bar(Gm.fr, e, d0, d1, -.15, FL[2] - .15, FL[2] + .15, .2);
        if (kind === 'stone') { for (const [p, q] of [[d0 - .3, d0 + .75], [d1 - .75, d1 + .3]]) bar(Gm.st, e, p, q, .1, 0, FL[3] - .5, .42); bar(Gm.st, e, d0 - .3, d1 + .3, .1, FL[3] - 1.5, FL[3] - .5, .42); } }
      if (!vd && y0 < FL[3] + 1) { const r = h(3); quad(r < .3 ? Gm.glB : r < .6 ? Gm.pgL : Gm.pg, e.at(d0, -.3), e.at(d1, -.3), Math.max(y0, FL[3]), FL[5]); if (y0 < FL[3] + .1) bar(Gm.fr, e, d0, d1, -.18, FL[4] - .12, FL[4] + .12, .17); for (const f of [1 / 3, 2 / 3]) bar(Gm.fr, e, d0 + (d1 - d0) * f - .04, d0 + (d1 - d0) * f + .04, -.24, Math.max(y0, FL[3]), FL[5], .07); }
      if (o.ter5 && o.ter5(i)) { quad(Gm.pgL, e.at(d0 - .3, -3.2), e.at(d1 + .3, -3.2), FL[5], FL[6]); quad4(Gm.deck, [...e.at(d0 - .3, .2), FL[5] + .28], [...e.at(d1 + .3, .2), FL[5] + .28], [...e.at(d1 + .3, -3.2), FL[5] + .28], [...e.at(d0 - .3, -3.2), FL[5] + .28]); bar(Gm.bx, e, d0, d1, -.2, FL[5] + .28, FL[5] + 1.4, .03); for (let d = d0 + .9; d < d1 - .5; d += 1.7) { const w = w2(...e.at(d, -1.5)); ter.push([w[0], G + FL[5] + .95, w[1], .7 + hash(i, d) * .35, .9]); } continue; }
      quad(h(5) < .55 ? Gm.pgL : Gm.pg, e.at(d0, -.3), e.at(d1, -.3), FL[5], FL[6]); bar(Gm.fr, e, mid - .04, mid + .04, -.24, FL[5], FL[6], .07); }
    return e; };
  const K = Math.hypot(1, .072), KE = Math.hypot(1, .087), s0 = BS[0];
  // 서면(渡辺通り): 광장 A 앞까지. 34.8~49.2는 5층 바닥까지 뚫린 입구
  const mW = BS.filter(s => s < PA - 2).map(s => (s - s0) * K).concat([(PA - s0) * K]);
  const eW = pod([s0, tw(s0)], [PA, tw(PA)], [0, 1], mW, { voidBay: i => i === 5 || i === 6, pierY: i => i === 6 ? FL[5] : 0, kind: i => i === 4 ? 'stone' : '', ter5: i => i >= 7 && i <= 9 });
  pod([PA, tw(PA)], [PN, tw(PN)], [0, 1], [0, (PN - PA) * K], { y0: YA });                                             // 광장 A 위(서면)
  const tN0 = te(PN); pod([PN, tN0], [PN, PB], [1, 0], [0].concat(BT.filter(t => t > 3 && t < PB - 3).map(t => t - tN0), [PB - tN0]));   // 북면(明治通り)
  pod([PN, PB], [PN, tw(PN)], [1, 0], [0, tw(PN) - PB], { y0: YA });                                                   // 광장 A 위(북면)
  pod([s0, te(s0)], [PN, te(PN)], [0, -1], BS.filter(s => s < PN - 3).map(s => (s - s0) * KE).concat([(PN - s0) * KE]));                        // 동면(因幡町通り)
  { const tS0 = te(s0), mS = [0].concat(BT.filter(t => t > tS0 + 4 && t < tw(s0) - 3).map(t => t - tS0), [tw(s0) - tS0]); pod([s0, tS0], [s0, tw(s0)], [-1, 0], mS, { kind: i => i === 4 || i === 5 ? 'car' : '' }); }   // 남면: 가운데 2칸 車寄せ
  cap([[s0, te(s0)], [PN, te(PN)], [PN, tw(PN)], [s0, tw(s0)]], FL[6], M.deck);
  // 서면 입구(2칸): 구리색 벽·천장, 안쪽 유리, 건물명 보
  { const dA = (34.8 - s0) * K + .3, dB = (49.2 - s0) * K - .3, D = 6.5, H = FL[5] - .32; quad(Gm.cu, eW.at(dA, .3), eW.at(dA, -D), 0, H); quad(Gm.cu, eW.at(dB, -D), eW.at(dB, .3), 0, H);
    quad4(Gm.cu, [...eW.at(dA, .3), H], [...eW.at(dB, .3), H], [...eW.at(dB, -D), H], [...eW.at(dA, -D), H]);
    quad(Gm.pgL, eW.at(dA, -D), eW.at(dB, -D), 0, 6.0); quad(Gm.st, eW.at(dA, -D), eW.at(dB, -D), 6.0, H); for (const y of [3.2, 6.0, 10.7, 15.2]) bar(Gm.fr, eW, dA, dB, -D + .12, y - .08, y + .08, .06); for (let f = 1; f < 5; f++) bar(Gm.fr, eW, dA + (dB - dA) * f / 5 - .04, dA + (dB - dA) * f / 5 + .04, -D + .12, 0, 6.0, .06);
    bar(Gm.fr, eW, dA, dB, -.6, 4.5, 5.7, .35); signW = [eW, dA, dB]; }
  // 북서 모서리 広場A: 뚫린 광장(4층 바닥 높이까지), 구리색 천장, 벽면 녹화(북쪽을 보는 벽)·건물명 보(서쪽을 보는 면)
  { const eA = seg([PA, PB], [PA, tw(PA)], [1, 0]), eB = seg([PA, PB], [PN, PB], [0, 1]);
    cap([[PA, PB], [PN, PB], [PN, tw(PN)], [PA, tw(PA)]], YA - .3, M.cu);
    quad(Gm.dk, eA.at(0), eA.at(eA.L), 0, 4.4); quad(Gm.fr, eA.at(0), eA.at(eA.L), 4.4, YA - .3);
    for (const [y0, y1] of [[4.9, 9.3], [9.9, 14.3]]) bar(Gm.grn, eA, 1.2, eA.L - 1.6, .12, y0, y1, .14);
    quad(Gm.pgL, eB.at(0), eB.at(eB.L), 0, YA - .3); for (const y of [3.2, 10.7]) bar(Gm.fr, eB, 0, eB.L, .08, y - .08, y + .08, .06); bar(Gm.fr, eB, eB.L / 2 - .06, eB.L / 2 + .06, .08, 0, YA - .3, .08);
    bar(Gm.fr, eB, 0, eB.L, .9, 5.7, 6.8, .3); signA = [eB, .6, eB.L - .6];
    for (const [s, t] of [[PN - .55, tw(PN) - .6], [PN - .55, 57.2], [89.2, tw(89.2) - .6]]) { const w = w2(s, t); Gm.fr.box(w[0], w[1], G, G + YA, S, .5, .5); }
    // 매화 장식(흰 원판 5개)
    const om = new THREE.MeshStandardMaterial({ color: 0xf3f2ee, roughness: .5, metalness: .2 }); for (const [d, y, r] of [[5.5, 12.6, .62], [9.6, 11.2, .5], [13.2, 7.6, .66], [6.8, 6.3, .5], [15.4, 12.9, .45]]) { if (d > eA.L - 2) continue; const p = P3(...eA.at(d, .34), y), c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .12, 10), om); c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(S[0], 0, S[1])); c.position.set(p[0], p[1], p[2]); c.castShadow = true; grp.add(c); } }
  // ── 6~7층 서면 북쪽: 틀 뒤 테라스 + 양 끝 유리 상자, 모서리는 밝은 틀의 유리 상자가 감쌈 ──
  { const box = (poly, faces, y0, y1) => { for (const [i, out] of faces) { const e = seg(poly[i], poly[(i + 1) % poly.length], out), n = Math.max(1, Math.round(e.L / 1.8)), w = e.L / n; for (let j = 0; j < n; j++) quad(hash(i, j, poly[0][0]) < .5 ? Gm.bxL : Gm.bx, e.at(w * j), e.at(w * (j + 1)), y0, y1);
        for (let j = 0; j <= n; j++) bar(Gm.bf, e, w * j - .035, w * j + .035, .04, y0, y1, .05); for (const y of y1 - y0 > 7 ? [y0 + .1, FL[7], y1 - .1] : [y0 + .1, y1 - .1]) bar(Gm.bf, e, 0, e.L, .04, y - .07, y + .07, .05); } cap(poly, y1, M.roof); };
    box([[6, 63.6], [6, tw(6)], [13.2, tw(13.2)], [13.2, 63.6]], [[0, [-1, 0]], [1, [0, 1]], [2, [1, 0]]], FL[6], FL[8]);
    box([[49.2, 63.6], [49.2, tw(49.2)], [56.4, tw(56.4)], [56.4, 63.6]], [[0, [-1, 0]], [1, [0, 1]], [2, [1, 0]]], FL[6], FL[8]);
    box([[56.4, 63.6], [56.4, tw(56.4)], [78, tw(78)], [78, 63.6]], [[1, [0, 1]]], FL[6], FL[7]);
    box([[78, 63.6], [78, tw(78)], [PN, tw(PN)], [PN, 56.4], [92.4, 56.4], [92.4, 63.6]], [[0, [-1, 0]], [1, [0, 1]], [2, [1, 0]], [3, [0, -1]]], FL[6], FL[8]);
    // 틀은 6~7층에서도 서면 저층부 선을 따라 이어짐(뒤는 테라스)
    const e = seg([s0, tw(s0)], [78, tw(78)], [0, 1]); for (const sv of BS) { if (sv > 78.1 || (sv > 6.1 && sv < 13.1)) continue; pier(e, (sv - s0) * K + (sv === s0 ? .3 : 0), FL[6], FL[8], .3, .3); }
    beam(e, 0, e.L, FL[8], .04, .3); bar(Gm.bx, seg([56.4, tw(56.4)], [78, tw(78)], [0, 1]), 0, 21.6 * K, -.45, FL[7], FL[7] + 1.15, .03);
    for (let sv = 58; sv < 77; sv += 2.3) { const w = w2(sv, 63.6 + 1.3 + hash(sv, 3) * Math.max(.3, tw(sv) - 63.6 - 2.8)), big = hash(sv, 9) < .35; ter.push([w[0], G + FL[7] + (big ? 2.0 : .65), w[1], big ? 1.2 + hash(sv, 1) * .5 : .8 + hash(sv, 2) * .4, big ? 1.15 : .75]); } }
  // 저층부 옥상(6층) 테라스: 유리 난간 + 식재
  { const lf = [], R = (() => { let s = 77; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const eE = seg([s0, te(s0)], [PN, te(PN)], [0, -1]); bar(Gm.bx, eE, 0, eE.L, -.35, FL[6], FL[6] + 1.15, .03); const eW2 = seg([s0, tw(s0)], [49.2, tw(49.2)], [0, 1]); bar(Gm.bx, eW2, 0, eW2.L, -.3, FL[6], FL[6] + 1.15, .03);
    const eN = seg([PN, te(PN)], [PN, 56.4], [1, 0]); bar(Gm.bx, eN, 0, eN.L, -.3, FL[6], FL[6] + 1.15, .03);
    for (let s = 1; s < 91; s += 2.6 + R() * 1.6) { const dep = -1.2 - te(s); if (dep < 2.2) continue; const big = R() < .3, p = w2(s, te(s) + 1.5 + R() * Math.max(.2, dep - 3.4)); lf.push([p[0], G + FL[6] + (big ? 2.4 : .7), p[1], big ? 1.5 + R() * .6 : .9 + R() * .5, big ? 1.1 : .75]); }
    for (let s = 15; s < 48; s += 2.6 + R()) { if (tw(s) - 63.6 < 1.6) continue; const w = w2(s, 63.6 + (tw(s) - 63.6) / 2); lf.push([w[0], G + FL[6] + .6, w[1], .75 + R() * .3, .75]); }
    for (let t = 2; t < 54; t += 3.2 + R()) { const w = w2(93.4, t); lf.push([w[0], G + FL[6] + .55, w[1], .65 + R() * .25, .75]); }
    const lm = tbShrubs(lf.concat(ter), std(0x4b7436, 1)); if (lm) grp.add(lm); }
  for (const k in Gm) { const m = Gm[k].mesh(M[k]); if (m) grp.add(m); }
  // 건물명 글자(서면 입구 보 · 광장 A 보)
  { const c = document.createElement('canvas'); c.width = 1024; c.height = 96; const g = c.getContext('2d'); g.fillStyle = '#2b2d2f'; g.fillRect(0, 0, 1024, 96); g.fillStyle = '#f4f2ec'; g.font = '600 54px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; try { g.letterSpacing = '14px'; } catch (e) {} g.fillText('ONE FUKUOKA BLDG.', 512, 50);
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8; const sm = night(new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: 0, roughness: .6, side: THREE.DoubleSide }));
    for (const [sg, o, y] of [[signW, -.18, 5.1], [signA, 1.27, 6.25]]) { const [e, dA, dB] = sg, m = (dA + dB) / 2, w = Math.min(9.6, dB - dA - .6), a = P3(...e.at(m + w / 2, o), y - .45), b = P3(...e.at(m - w / 2, o), y - .45), cc = P3(...e.at(m - w / 2, o), y + .45), d = P3(...e.at(m + w / 2, o), y + .45);   // 밖에서 볼 때 왼쪽(북)에서 오른쪽(남)으로 읽히게
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...cc, ...a, ...cc, ...d], 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2)); geo.computeVertexNormals(); grp.add(new THREE.Mesh(geo, sm)); }
  }
  // 충돌: 저층부 외곽(광장 A는 비움)
  { const P = [[s0, te(s0)], [PN, te(PN)], [PN, PB], [PA, PB], [PA, tw(PA)], [s0, tw(s0)]].map(p => w2(p[0], p[1]));
    const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
}
// 天神ブリッククロス — 2025-04-09 준공. 天神1-14-18, 北棟 지상 18층·南棟 13층 (日本生命·積水ハウス 보도자료)
//  외벽: 赤煉瓦文化館·天神地下街를 잇는 "レンガ調の化粧壁" — 사진(Commons 'TENJIN BRICK CROSS', 보도자료 외관): 짙은 갈색 굵은 격자(칸마다 가는 창살 1개, 아래쪽 작은 유리 가로대), 저층 2개층은 벽돌 기둥 열주
//  높이는 공표값을 찾지 못해 층고 4.25m(저층부 10m)로 계산 — 北棟 약 78m, 南棟 약 57m
function buildBrickCross() {
  const N = [[543.8, 130.6], [505.3, 153.4], [503.7, 148.0], [489.1, 98.3], [509.7, 98.3], [532.9, 91.2]];
  const S = [[489.1, 98.3], [478.2, 61.4], [483.5, 59.8], [497.4, 55.7], [509.7, 98.3]];
  const sk = { glass: 0x5f7f9c, wall: 0x3b302b, mull: 0x3b302b, spand: .35, head: .25, pitch: 3.2, mullW: .5, mullD: .38, recess: .2, lit: .4, transom: [.85], sub: 1, hbar: true };
  const base = [{ h: 5.5, kind: 'shop' }, { h: 4.5, kind: 'shop' }];
  const up = n => Array.from({ length: n }, () => ({ h: 4.25 }));
  buildFacadeBldg({ name: 'BrickCrossN', vols: [{ poly: N, y0: 0, y1: 10 + 16 * 4.25, parapet: 1.0, floors: base.concat(up(16)), skin: sk, seed: 41 }] });
  buildFacadeBldg({ name: 'BrickCrossS', vols: [{ poly: S, y0: 0, y1: 10 + 11 * 4.25, parapet: 1.0, floors: base.concat(up(11)), skin: sk, seed: 43 }] });
  // 저층부 벽돌 기둥 열주 + 어두운 처마 띠 (사진·보도자료 이미지)
  const brick = new THREE.MeshStandardMaterial({ color: 0x7b4434, roughness: .9 }), dark = new THREE.MeshStandardMaterial({ color: 0x2a2624, roughness: .6, metalness: .3 });
  for (const P of [N, S]) { const sg = fkPolyOrient(P);
    for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < 4) continue; const tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg;
      const n = Math.max(1, Math.round(L / 6.4)); for (let k = 0; k <= n; k++) { const s = Math.min(L - .6, Math.max(.6, k * L / n)); const b = new THREE.Mesh(new THREE.BoxGeometry(1.1, 10, .9), brick); b.position.set(x1 + tx * s + nx * .45, groundY + 5, z1 + tz * s + nz * .45); b.rotation.y = Math.atan2(nx, nz); b.castShadow = true; scene.add(b); }
      const c = new THREE.Mesh(new THREE.BoxGeometry(L, .7, 1.6), dark); c.position.set((x1 + x2) / 2 + nx * .8, groundY + 10.2, (z1 + z2) / 2 + nz * .8); c.rotation.y = Math.atan2(nx, nz); scene.add(c); } }
}
// ヒューリックスクエア福岡天神 — 2024-12 준공(상업 2025-01-31 개업). 天神2-8-49, 지상 19층·높이 약 92m (福岡市 인정 빌딩 페이지)
//  층 구성(Impress 기사 단면도): B2~2F 상업 / 3~8F 오피스 / 9F 옥상정원(空中階 庭園) / 10~19F 호텔(ザ・ゲートホテル) / 최상부 스카이로비·레스토랑 + 기계실
//  사진(공식 외관): 저층 어두운 유리 / 오피스층 베이지 띠 + 청색 리본창 / 9층 녹화 / 호텔층 베이지 격자에 개구창 / 상부 2개층 연속 유리 / 접은 종이 같은 다면체 크라운(HULIC 마크)
//  사진 비율로 잰 높이: 저층 11m · 오피스 25m · 정원층 4.7m · 호텔 27m · 스카이로비 7m · 크라운 18m (합 92.7m)
function buildHulicSquare() {
  const P = [[845.4, -64.8], [833.5, -109.6], [808.2, -102.9], [820.1, -58.1]]; // OSM 178655107, 북변(845→820)이 明治通り
  const beige = 0xd8cab0;
  const Pin = (() => { const c = [P.reduce((a, q) => a + q[0], 0) / 4, P.reduce((a, q) => a + q[1], 0) / 4]; return P.map(p => [c[0] + (p[0] - c[0]) * .9, c[1] + (p[1] - c[1]) * .93]); })();
  buildFacadeBldg({ name: 'Hulic', vols: [
    { poly: P, y0: 0, y1: 11, parapet: 0, floors: [{ h: 6, kind: 'shop' }, { h: 5, kind: 'shop' }], skin: { glass: 0x3e4b52, wall: 0x2f3336, mull: 0x2a2d30, spand: .3, pitch: 1.8, mullW: .12, mullD: .1, recess: .15 }, seed: 51 },
    { poly: P, y0: 11, y1: 36.2, parapet: 0, floors: Array.from({ length: 6 }, () => ({ h: 4.2 })), skin: { glass: 0x6f9ec4, wall: beige, mull: 0xc9bca2, spand: 1.5, head: .25, pitch: 1.5, mullW: .06, mullD: .05, recess: .2, lit: .5, hbar: true }, seed: 52 },
    { poly: Pin, y0: 36.2, y1: 40.9, parapet: 0, floors: [{ h: 4.7 }], skin: { glass: 0x33424a, wall: 0x6b6458, mull: 0x5b554b, spand: .2, pitch: 3, mullW: .1, mullD: .08, recess: .1, lit: .6 }, seed: 53 },
    { poly: P, y0: 40.9, y1: 68.1, parapet: 0, floors: Array.from({ length: 8 }, () => ({ h: 3.4 })), skin: { glass: 0x4f7896, wall: beige, mull: beige, punched: true, ww: 1.15, wh: 1.95, sill: .8, pitch: 1.75, recess: .35, lit: .55, minLen: 1 }, seed: 54 },
    { poly: P, y0: 68.1, y1: 75.1, parapet: 0, floors: [{ h: 3.5 }, { h: 3.5 }], skin: { glass: 0x2c3e4c, wall: beige, mull: 0xb9ad94, spand: .35, pitch: 1.6, mullW: .06, mullD: .05, recess: .1, lit: .6 }, seed: 55 },
  ] });
  // 9층 정원: 테두리 화단 + 나무
  const green = new THREE.MeshStandardMaterial({ color: 0x4f6f36, roughness: 1, flatShading: true });
  for (let i = 0; i < 4; i++) { const a = P[i], b = P[(i + 1) % 4], c = Pin[i], d = Pin[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = 1; k < L; k += 1.6) { const t = k / L, x = (a[0] + (b[0] - a[0]) * t + c[0] + (d[0] - c[0]) * t) / 2, z = (a[1] + (b[1] - a[1]) * t + c[1] + (d[1] - c[1]) * t) / 2;
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(.6 + (k * 7 % 3) * .15, 0), green); m.position.set(x, groundY + 36.9 + (k % 3) * .3, z); m.scale.y = .8 + (k % 2) * .5; scene.add(m); } }
  // 크라운(75.1 → 92): 접은 종이처럼 안팎으로 꺾인 베이지 삼각 패널 3단 + 북측 상단 HULIC 마크
  { const pos = [], sg = fkPolyOrient(P), rows = 3, y0 = 75.1, y1 = 92, rh = (y1 - y0) / rows;
    for (let i = 0; i < 4; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % 4], L = Math.hypot(x2 - x1, z2 - z1), tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg; const n = Math.max(2, Math.round(L / 4.2));
      const pt = (s, y, o) => [x1 + tx * s + nx * o, groundY + y, z1 + tz * s + nz * o];
      for (let r = 0; r < rows; r++) { const ya = y0 + r * rh, yb = ya + rh; for (let k = 0; k < n; k++) { const sa = k * L / n, sb = (k + 1) * L / n, sm = (sa + sb) / 2, o = ((k + r) % 2 ? .9 : -.3);
        pos.push(...pt(sa, ya, 0), ...pt(sb, ya, 0), ...pt(sm, (ya + yb) / 2, o), ...pt(sb, ya, 0), ...pt(sb, yb, 0), ...pt(sm, (ya + yb) / 2, o), ...pt(sb, yb, 0), ...pt(sa, yb, 0), ...pt(sm, (ya + yb) / 2, o), ...pt(sa, yb, 0), ...pt(sa, ya, 0), ...pt(sm, (ya + yb) / 2, o)); } } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xdcd0b8, roughness: .55, metalness: .1, side: THREE.DoubleSide, flatShading: true })); m.castShadow = true; scene.add(m);
    const cap = new THREE.ShapeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z)))); cap.rotateX(-Math.PI / 2); const cm = new THREE.Mesh(cap, new THREE.MeshStandardMaterial({ color: 0x8e8a82, roughness: .9 })); cm.position.y = groundY + 91.6; scene.add(cm);
    const [a, b] = [P[0], P[3]], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, L = Math.hypot(b[0] - a[0], b[1] - a[1]); const nx = (b[1] - a[1]) / L * -sg, nz = -(b[0] - a[0]) / L * -sg;
    const nn = (() => { const cx = P.reduce((s, q) => s + q[0], 0) / 4, cz = P.reduce((s, q) => s + q[1], 0) / 4; const d = Math.sign((mx - cx) * nx + (mz - cz) * nz) || 1; return [nx * d, nz * d]; })();
    ntText('HULIC', '#127a8c', 1.3, mx + nn[0] * 1.0, 88.6, mz + nn[1] * 1.0, nn[0], nn[1], { w: 800 }); }
}
// 天神住友生命FJビジネスセンター — 2026-12 다시 제작 (이전: 지도 외곽선 전체(광장 포함)를 밀어 올린 기둥 + 유리 사진 한 장, 모서리에 같은 폭의 발코니 띠)
function buildFJ() {
  // 天神住友生命FJビジネスセンター — 天神2-8-35, 2025-06-30 준공·2025-09-03 개업. 설계 日建設計·竹中工務店, 시공 竹中工務店
  //  수치: 敷地 2,820.15㎡ / 建築面積 1,884.86㎡ / 지상 24층·지하 2층·塔屋 2층 / 높이 112.96m(軒高 105.66m) / 基準階 貸室 5~17층 약 1,268㎡, 18~23층 약 1,114㎡ (skyskysky.net 건물 자료·준공 보도자료)
  //  평면: 준공 보도자료의 中層階平面図에서 직접 읽음(기둥 한 칸을 7.2m로 두고 축척)
  //   · 북쪽 벽 직선부 49.2m, 서쪽 유리선까지 52.7m. 기둥은 동서 7.2m × 7줄, 남북 6.0m 간격. 창살은 기둥 한 칸의 1/4 = 1.8m
  //   · 북서 발코니: 북쪽 벽 끝에서 시작해 모서리를 돌아 서쪽 벽을 따라 약 22m — 가운데가 3m쯤 부푼 초승달 모양
  //   · 코어는 남동쪽(u 0~39.4, v 18~31.8), 사무실은 북쪽 띠 + 남서쪽 블록(u 36.1~52.7, v ~37.6)
  //  위치: OSM 건물 외곽(way 1348627645)의 북동 모서리·변 방향에 평면도를 맞춤. OSM 외곽에서 북서로 튀어나온 삼각형은 건물이 아니라 광장(明治通り가 꺾여 대각선으로 지나는 자리 — 현장 안내판의 1F 平面図와 일치)
  //  입면: skyskysky.net 2026-05-14 사방 사진(북·북동·북서·서·남서·남·남동) + 사용자 제공 사진 11장
  //   · 18층부터 북면 전체가 약 3.6m 물러남(貸室 1,268→1,114㎡ = 154㎡ ÷ 북면 49m ≈ 3.1m와 맞음). 발코니도 18~23층은 북쪽에서 3.6m 들어가고 남쪽 끝이 짧음
  //   · 발코니는 3층부터 층마다: 흰 슬래브 띠 + 화단 + 유리 난간, 1.8m 간격의 가는 흰 기둥이 전 층을 관통
  //   · 유리 커튼월 + 1.8m 간격 흰 세로 핀(비스듬히 보면 면이 하얗게 보일 만큼 깊음), 핀은 옥상 위로 빗처럼 솟음
  //   · 저층: 3층 슬래브 밑 목재 천장, 2층 테라스(흰 띠·식재·유리 난간), 1층 유리 점포(북서 모서리가 둥근 Shop·Cafe), 북동쪽은 2층으로 오르는 큰 계단·통로·필로티, 짙은 회색 사각 기둥
  //   · 남면은 코어 앞 회색 루버 격자, 동면은 북쪽 유리 조금 + 회색 패널 벽, 남서 블록 남면은 아래 회색 벽 + 위 유리
  //  추정: 층고(1·2층 6.4m, 3층 이상 4.28m — 軒高 105.66m에 맞춰 배분), 핀 깊이 .55m, 18층 이상 발코니 남쪽 끝, 저층부 치수(테라스 폭·계단 폭·점포 유리선), 塔屋 크기, 광장 시설물 위치, 동면 유리 폭
  const G = groundY, grp = new THREE.Group(); grp.name = 'FK_FJ'; scene.add(grp);
  const O = [917.7, -83.2], U = [.9648, -.2631], V = [-.2631, -.9648];                       // u = 서쪽(북면을 따라), v = 남쪽
  const w2 = (u, v) => [O[0] + U[0] * u + V[0] * v, O[1] + U[1] * u + V[1] * v], P3 = (u, v, y) => { const p = w2(u, v); return [p[0], G + y, p[1]]; };
  const wd = t => [U[0] * t[0] + V[0] * t[1], U[1] * t[0] + V[1] * t[1]];
  const FL = n => n <= 1 ? 0 : n === 2 ? 6.4 : 12.8 + (n - 3) * 4.28, TOP = 105.66, Y18 = FL(18), Y24 = FL(24), SOF = 12.24;
  const std = (c, r, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const frac = x => x - Math.floor(x), hash = (a, b, c = 0) => frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
  const M = { gl: std(0x4d7aa6, .07, { metalness: .8, envMapIntensity: 1.2 }), glB: std(0x5e88b1, .1, { metalness: .72, envMapIntensity: 1.15 }), glL: night(std(0x4d7aa6, .1, { metalness: .6, emissive: 0xdcc394, emissiveIntensity: 0 })),
    sp: std(0x6586a4, .12, { metalness: .7, envMapIntensity: 1.1 }), scr: std(0x8fb0c9, .08, { metalness: .6, envMapIntensity: 1.25 }), mul: std(0xcfd6da, .4, { metalness: .5 }),
    fin: std(0xf0f1f0, .5, { metalness: .1 }), slab: std(0xe9eae7, .6), sof: std(0x8f9397, .75), deck: std(0x9c9a94, .9),
    bg: std(0x263847, .1, { metalness: .75, envMapIntensity: 1.0 }), bgL: night(std(0x2b3f50, .12, { metalness: .5, emissive: 0xcfb284, emissiveIntensity: 0 })),
    rail: std(0x93b9d4, .06, { metalness: .6, envMapIntensity: 1.3 }), grn: std(0x4b7436, 1),
    wood: std(0xab7a4c, .8, { emissive: 0x5c3b1d, emissiveIntensity: .28 }), wh: std(0xf1f1ee, .55), col: std(0x2c2e31, .6, { metalness: .2 }), dk: std(0x1b1d20, .8),
    gp: std(0x6f7276, .7, { metalness: .2 }), lv: std(0xa3a7ab, .55, { metalness: .4 }), lvD: std(0x34373b, .8),
    lobby: night(std(0x4f6676, .1, { metalness: .55, emissive: 0x8f7046, emissiveIntensity: 0 })), shop: night(std(0x7d929b, .08, { metalness: .45, emissive: 0xa08558, emissiveIntensity: 0 })),
    pave: std(0xb9b6ae, .95), roof: std(0x4a4c4f, .9), ivy: std(0x3f6630, 1), brk: std(0x6a4a32, .85) };
  const Gm = {}; for (const k in M) Gm[k] = tbGeo();
  const seg = (a, b, out) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; let n = [t[1], -t[0]]; if (n[0] * out[0] + n[1] * out[1] < 0) n = [-n[0], -n[1]];
    return { a, b, L, t, n, at: (d, o = 0) => [a[0] + t[0] * d + n[0] * o, a[1] + t[1] * d + n[1] * o], ax: wd(t) }; };
  const quad = (g, p, q, y0, y1) => g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1));
  const quad4 = (g, a, b, c, d) => g.quad(P3(...a), P3(...b), P3(...c), P3(...d));
  const bar = (g, e, d0, d1, o, y0, y1, hp) => { const m = e.at((d0 + d1) / 2, o), w = w2(m[0], m[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, (d1 - d0) / 2, hp); };
  const cap = (poly, y, mat) => { const sh = new THREE.Shape(poly.map(p => { const w = w2(p[0], p[1]); return new THREE.Vector2(w[0], -w[1]); })), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = G + y; m.receiveShadow = true; grp.add(m); };
  const strip = (g, A, B, yA, yB) => { for (let i = 0; i < A.length - 1; i++) quad4(g, [...A[i], yA], [...A[i + 1], yA], [...B[i + 1], yB], [...B[i], yB]); };
  const vwall = (g, A, y0, y1) => strip(g, A, A, y0, y1);
  const inset = (A, B, d) => A.map((p, i) => { const q = B[i], L = Math.hypot(q[0] - p[0], q[1] - p[1]), f = L < .01 ? 0 : Math.min(1, d / L); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; });
  const walk = (P, step, s0, fn) => { let acc = s0; for (let i = 0; i < P.length - 1; i++) { const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .01) continue; while (acc <= L) { const f = acc / L; fn([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], [(b[0] - a[0]) / L, (b[1] - a[1]) / L]); acc += step; } acc -= L; } };
  const post = (g, p, t, y0, y1, ha, hp) => { const w = w2(p[0], p[1]); g.box(w[0], w[1], G + y0, G + y1, wd(t), ha, hp); };
  const lf = [];

  // ── 유리 커튼월 + 흰 세로 핀: 층마다 위쪽은 투명 유리(7.2m 단위로 밝기 변화), 아래쪽 .9m는 스팬드럴 ──
  const wall = (a, b, out, k0, k1, o = {}) => { const e = seg(a, b, out), n = o.n || Math.max(1, Math.round(e.L / 1.8)), w = e.L / n;
    for (let k = k0; k <= k1; k++) { const y0 = FL(k), y1 = k === 24 ? TOP : FL(k + 1);
      if (k === 24) { quad(Gm.scr, e.at(0), e.at(e.L), y0, y1); continue; }
      quad(Gm.sp, e.at(0), e.at(e.L), y0, y0 + .9); bar(Gm.mul, e, 0, e.L, .03, y0 + .86, y0 + .94, .035);
      for (let j = 0; j < n; j += 4) { const r = hash(j, k, a[0] * 1.3 + a[1] * .7); quad(r < .1 ? Gm.glB : r < .34 ? Gm.glL : Gm.gl, e.at(w * j), e.at(Math.min(e.L, w * (j + 4))), y0 + .9, y1); } }
    if (!o.noFin) for (let j = o.f0 ? 1 : 0; j <= n - (o.f1 ? 1 : 0); j++) bar(Gm.fin, e, w * j - .08, w * j + .08, .3, FL(k0) - (o.drop || 0), k1 === 24 ? TOP + .35 : FL(k1 + 1) + (o.comb || 0), .275);
    return e; };
  // 북면(明治通り): 3~17층은 v=1.0, 18층부터 3.6m 물러남
  { const e = wall([0, 1], [49.2, 1], [0, -1], 3, 17, { drop: .4, comb: 1.3 }); quad(Gm.sp, e.at(0), e.at(e.L), Y18, Y18 + 1.1);
    wall([0, 4.6], [49.2, 4.6], [0, -1], 18, 24);
    cap([[0, 1], [49.2, 1], [49.2, 4.6], [0, 4.6]], Y18 + .03, M.roof);
    bar(Gm.wh, seg([0, .6], [49.2, .6], [0, -1]), 0, 49.2, 0, SOF - .04, 13.0, .16); bar(Gm.wh, seg([-.1, .44], [-.1, 9], [-1, 0]), 0, 8.56, 0, SOF - .04, 13.0, .16); }
  // 서면 남쪽(발코니 남쪽 끝 ~ 남서 모서리)·남서 블록 남면·동면 북쪽 유리
  wall([52.7, 23.1], [52.7, 38.6], [1, 0], 3, 17, { f0: 1 }); wall([52.7, 23.1], [52.7, 38.6], [1, 0], 18, 24, { f0: 1 }); wall([52.7, 20.8], [52.7, 23.1], [1, 0], 18, 24, { n: 1, f0: 1 });
  wall([52.7, 38.6], [36.1, 38.6], [0, 1], 6, 24);
  wall([0, 1], [0, 8.2], [-1, 0], 3, 17, { f1: 1 }); wall([0, 4.6], [0, 8.2], [-1, 0], 18, 24, { f1: 1 }); quad(Gm.sp, [0, 1], [0, 4.6], Y18, Y18 + 1.1);
  // 회색 패널 벽: 동면(코어), 남서 블록 동쪽 옆면·남면 아래, 서면 아래
  quad(Gm.gp, [0, 8.2], [0, 9], 12.8, TOP); quad(Gm.gp, [0, 9], [0, 34.7], 0, TOP + .3);
  quad(Gm.gp, [36.1, 34.7], [36.1, 38.6], 0, TOP); quad(Gm.gp, [52.7, 38.6], [36.1, 38.6], 0, FL(6)); quad(Gm.gp, [52.7, 23.8], [52.7, 38.6], 0, 12.8);
  for (const [y0, y1] of [[2.2, 4.6], [14.5, 16.4]]) bar(Gm.lvD, seg([52.7, 38.6], [36.1, 38.6], [0, 1]), 3, 9, .06, y0, y1, .05);
  // 남면: 코어 벽 + 앞에 뜬 루버 격자(가로 살 + 1.8m 간격 세로 살)
  { const e = seg([36.1, 34.7], [0, 34.7], [0, 1]); quad(Gm.gp, e.at(0, -.9), e.at(e.L, -.9), 0, TOP); quad(Gm.gp, e.at(0), e.at(e.L), 0, 7.6);
    for (let y = 8.2; y < TOP - .3; y += 1.07) bar(Gm.lv, e, 0, e.L, -.1, y - .13, y + .13, .09);
    for (let d = .9; d < e.L; d += 1.8) bar(Gm.lv, e, d - .07, d + .07, .05, 7.6, TOP, .1);
    bar(Gm.gp, e, 0, e.L, -.4, TOP - .5, TOP + .3, .5); }

  // ── 북서 발코니 ──
  const LO = [[49.2, .8], [50.6, 1.3], [52, 2.35], [53.5, 3.8], [54.8, 5.1], [55.4, 6.7], [55.7, 8.2], [55.7, 10.7], [55.5, 13.1], [55.1, 16.2], [54.5, 19.3], [53.7, 22], [52.7, 23.1]];
  const LI = [[49.2, 1], [49.9, 1.9], [50.6, 2.9], [51.4, 3.9], [52, 4.9], [52.45, 6], [52.7, 7], [52.7, 10.7], [52.7, 13.1], [52.7, 16.2], [52.7, 19.3], [52.7, 22], [52.7, 23.1]];
  const UO = [[49.2, 4.4], [50.6, 4.9], [52, 5.95], [53.5, 7.4], [54.8, 8.7], [55.4, 10.3], [55.7, 11.8], [55.7, 13.5], [55.5, 15.2], [55.1, 17], [54.5, 18.6], [53.7, 19.9], [52.7, 20.8]];
  const UI = [[49.2, 4.6], [49.9, 5.5], [50.6, 6.5], [51.4, 7.5], [52, 8.5], [52.45, 9.6], [52.7, 10.6], [52.7, 13.5], [52.7, 15.2], [52.7, 17], [52.7, 18.6], [52.7, 19.9], [52.7, 20.8]];
  const balcony = (BO, BI, k0, k1, sid) => { const IN = inset(BO, BI, .7), RL = inset(BO, BI, .1);
    for (let k = k0; k <= k1 + 1; k++) { const y = FL(k), base = k === 3, roofK = k === k1 + 1;
      if (!(sid && k === k0)) { strip(Gm.deck, BO, BI, y + .02, y + .02); if (!base) strip(Gm.sof, BO, BI, y - .36, y - .36); vwall(Gm.slab, BO, base ? SOF - .04 : y - .36, y + .14); }
      if (k === 24) { vwall(Gm.scr, RL, y + .14, TOP); continue; }
      if (!(sid && k === k0)) { strip(Gm.grn, RL, IN, y + .4, y + .4); vwall(Gm.grn, RL, y + .14, y + .42); vwall(Gm.slab, IN, y + .02, y + .4); vwall(Gm.rail, RL, y + .42, y + 1.22);
      let c = 0; walk(BO, 2.3, 1.1, p => { c++; if (hash(c, k, sid) < .6) { const w = w2(p[0], p[1]); lf.push([w[0], G + y + .5, w[1], .32 + hash(c, k, 3) * .2, .7]); } }); }
      if (roofK) continue;
      for (let i = 0; i < BI.length - 1; i++) { if (Math.hypot(BI[i + 1][0] - BI[i][0], BI[i + 1][1] - BI[i][1]) < .05) continue; quad(hash(i, k, sid + 5) < .3 ? Gm.bgL : Gm.bg, BI[i], BI[i + 1], y + .02, FL(k + 1) - .36); } }
    walk(BO, 1.8, .9, (p, t) => post(Gm.fin, p, t, FL(k0) - (k0 === 3 ? .5 : 0), k1 === 23 ? TOP + .35 : FL(k1 + 1) + 1.3, .09, .14)); };
  balcony(LO, LI, 3, 17, 0); balcony(UO, UI, 18, 23, 1);

  // ── 옥상(24층 = 스카이테라스): 난간벽 안쪽 바닥 + 塔屋 ──
  cap([[0, 4.6], ...UO, [52.7, 38.6], [36.1, 38.6], [36.1, 34.7], [0, 34.7]], Y24 + .05, M.roof);
  { const w = w2(21, 21.5); Gm.lv.box(w[0], w[1], G + Y24, G + 112.7, U, 15, 9.5); Gm.gp.box(w[0], w[1], G + 112.7, G + 112.96, U, 15.3, 9.8); }

  // ── 저층부 ──
  const DO = [[49.2, .2], [51, .5], [52.7, 1.5], [54.4, 2.9], [55.8, 4.4], [56.6, 6.2], [56.9, 8], [56.9, 10.7], [56.7, 13.2], [56.2, 16.4], [55.4, 19.6], [54.3, 22.4], [52.9, 23.8]];     // 2층 테라스 가장자리
  const G2 = [[0, 9], [17.3, 9], [17.3, 4.6], [46, 4.6], [48, 5.6], [49.1, 7.4], [49.4, 9.6], [49.4, 23.8]];                                                                     // 2층 유리선(동쪽은 필로티 뒤로 물러남)
  const S1 = [[27, 2.2], [49.2, 2.2], [51, 2.5], [52.3, 3.3], [53.5, 4.5], [54.4, 6], [54.8, 8], [54.8, 10.7], [54.6, 13.2], [54.2, 16.3]];                                         // 1층 점포 유리선
  // 3층 슬래브 밑 목재 천장(필로티·테라스 위)
  cap([[0, .6], [49.2, .6], ...LO.slice(1), [49.4, 23.1], ...G2.slice(0, 7).reverse()], SOF, M.wood);
  // 짙은 회색 사각 기둥(7.2m 간격)
  for (const u of [1.9, 8.43, 15.63, 22.83, 30.03, 37.23, 44.43]) { const w = w2(u, 2.9); Gm.col.box(w[0], w[1], G, G + SOF, U, .65, .65); }
  for (const v of [14.2, 20.2]) { const w = w2(51.4, v); Gm.col.box(w[0], w[1], G + 6.4, G + SOF, U, .5, .5); }
  // 2층: 물러난 유리(로비·라운지) + 창살
  vwall(Gm.lobby, G2, 6.42, SOF); walk(G2, 1.8, .9, (p, t) => post(Gm.col, p, t, 6.42, SOF, .05, .09)); quad(Gm.gp, [49.4, 23.8], [52.7, 23.8], 0, 12.8);
  // 필로티 뒷벽(1층): 오피스 로비 유리 / 통로 안쪽
  quad(Gm.lobby, [0, 9], [17.3, 9], .1, 6.42); quad(Gm.dk, [17.3, 9], [27, 9], 0, 5.46); quad(Gm.dk, [17.3, 4.6], [17.3, 9], 5.46, 6.42); quad(Gm.dk, [27, 2.2], [27, 9], 0, 5.46); bar(Gm.col, seg([0, 9], [17.3, 9], [0, -1]), 0, 17.3, .06, 6.3, 6.6, .08);
  // 2층 테라스: 바닥·밑면·흰 띠·화단·유리 난간
  { const poly = [[17.3, .2], ...DO, ...G2.slice(2).reverse()]; cap(poly, 6.42, M.deck); cap(poly, 5.46, M.wood);
    quad(Gm.wh, [17.3, 4.6], [17.3, .2], 5.46, 6.42); quad4(Gm.dk, [17.3, 4.6, 5.46], [27, 4.6, 5.46], [27, 9, 5.46], [17.3, 9, 5.46]);
    const edge = [[17.3, .2], ...DO], inn = [[17.3, .8], [49.2, .8], [50.8, 1.1], [52.4, 2.05], [54, 3.35], [55.3, 4.75], [56.05, 6.4], [56.3, 8.05], [56.3, 10.7], [56.1, 13.1], [55.6, 16.2], [54.85, 19.3], [53.8, 22], [52.9, 23.2]];
    vwall(Gm.wh, edge, 5.46, 6.8); strip(Gm.grn, edge, inn, 6.8, 6.8); vwall(Gm.wh, inn, 6.42, 6.8);
    const rl = inn.map((p, i) => [p[0] + (p[0] - edge[i][0]) * .15, p[1] + (p[1] - edge[i][1]) * .15]); walk(rl, .45, .2, (p, t) => post(Gm.col, p, t, 6.8, 7.85, .02, .02)); vwall(Gm.col, rl, 7.8, 7.88);
    let c = 0; walk(edge.map((p, i) => [(p[0] + inn[i][0]) / 2, (p[1] + inn[i][1]) / 2]), 2.1, 1.6, p => { c++; if (hash(c, 2, 9) < .7) { const q = w2(p[0], p[1]); lf.push([q[0], G + 7.05, q[1], .4 + hash(c, 5, 1) * .25, .7]); } }); }
  // 1층 점포: 둥근 모서리 유리 + 가는 흰 창살, 남쪽은 벽
  vwall(Gm.shop, S1, .12, 5.46); walk(S1, 1.5, .75, (p, t) => post(Gm.mul, p, t, .12, 5.46, .03, .09)); vwall(Gm.col, S1, 0, .12); bar(Gm.col, seg([27, 2.2], [49.2, 2.2], [0, -1]), 0, 22.2, .05, 4.3, 4.55, .07);
  quad4(Gm.gp, [54.2, 16.3, 0], [52.9, 23.8, 0], [52.9, 23.8, 5.46], [54.2, 16.3, 5.46]);
  // 북동쪽 큰 계단(땅 → 2층 테라스): 흰 옆판 + 유리 난간, 아래는 벽면 녹화
  { const a = 5.5, b = 17.3, h = 6.42, yAt = u => (u - a) / (b - a) * h;
    for (const v of [0, 2.15]) { quad4(Gm.wh, [a - 1.2, v, 0], [b, v, h - 1.15], [b, v, h + .25], [a - .4, v, .25]); quad4(Gm.rail, [a, v, .25], [b, v, h + .25], [b, v, h + 1.1], [a, v, 1.1]); }
    quad4(Gm.deck, [a, 0, 0], [b, 0, h], [b, 2.15, h], [a, 2.15, 0]); quad4(Gm.sof, [a - 1.2, 0, .02], [b, 0, h - 1.15], [b, 2.15, h - 1.15], [a - 1.2, 2.15, .02]);
    quad4(Gm.ivy, [9.2, .15, 0], [b, .15, 0], [b, .15, h - 1.2], [9.2, .15, yAt(9.2) - 1.25]); quad4(Gm.ivy, [9.2, 2, 0], [b, 2, 0], [b, 2, h - 1.2], [9.2, 2, yAt(9.2) - 1.25]); quad(Gm.dk, [9.2, .15], [9.2, 2], 0, yAt(9.2) - 1.25); }
  // 광장(북서): 포장 + 상징목(山桜, 높이 약 13m) + 벤치·화단
  cap([[0, -.6], [49, -.6], [66.2, 8.2], [74.6, 17], [74.6, 19.7], [53.2, 19.8], [53.2, 23.8], [50, 23.8], [50, 9], [0, 9]], .05, M.pave);
  { const tp = w2(61.5, 11.5), tr = new THREE.Mesh(new THREE.CylinderGeometry(.22, .34, 6.2, 8), M.brk); tr.position.set(tp[0], G + 3.1, tp[1]); tr.castShadow = true; grp.add(tr);
    for (const [du, dv, y, r] of [[0, 0, 9.4, 3.2], [2.2, .9, 8.3, 2.6], [-2.1, 1.1, 8.5, 2.7], [.5, -2.3, 8.4, 2.5], [-.8, 2.3, 8.9, 2.4], [1.6, -1.2, 10.6, 2.3], [-1.3, -.9, 10.9, 2.3], [.3, .8, 11.6, 2.1], [2.6, -1.6, 7.6, 1.9], [-2.6, -1.2, 7.7, 1.9]]) { const q = w2(61.5 + du, 11.5 + dv); lf.push([q[0], G + y, q[1], r, .8]); }
    const ring = seg([59.3, 11.5], [63.7, 11.5], [0, 1]); bar(Gm.brk, ring, 0, 4.4, 0, .05, .5, 2.2); { const q = w2(61.5, 11.5); Gm.grn.box(q[0], q[1], G + .5, G + .56, U, 2.0, 2.0); }
    for (const [u0, v0, u1, v1] of [[56.5, 3.6, 62.5, 6.7], [66.5, 10.6, 71.5, 15.6]]) { const e = seg([u0, v0], [u1, v1], [0, 1]); bar(Gm.col, e, 0, e.L, .5, .05, .5, .5); bar(Gm.grn, e, .12, e.L - .12, .5, .5, .58, .38); for (let d = .8; d < e.L; d += 1.5) { const q = w2(...e.at(d, .5)); lf.push([q[0], G + .85, q[1], .45 + hash(d, u0) * .25, .75]); } }
    for (const [u, v] of [[58.5, 16.5], [66, 17.5]]) { const q = w2(u, v); Gm.brk.box(q[0], q[1], G + .05, G + .47, U, 1.1, .28); } }
  for (const k in Gm) { const m = Gm[k].mesh(M[k]); if (m) grp.add(m); }
  { const lm = tbShrubs(lf, std(0x4f7a38, 1)); if (lm) grp.add(lm); }
  // 충돌: 타워 + 테라스 외곽(광장은 비움)
  { const P = [[0, .2], [49.2, .2], [54.4, 2.9], [56.9, 8], [56.2, 16.4], [52.9, 23.8], [52.7, 38.6], [36.1, 38.6], [36.1, 34.7], [0, 34.7]].map(p => w2(p[0], p[1]));
    const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
}

// ------------------------------------------------------------ 福岡市赤煉瓦文化館 (旧日本生命九州支店, 1909, 辰野金吾·片岡安, 重要文化財)
//  외곽: OSM way 314743807 / 높이: OSM 12m(처마) · PLATEAU 최고점 18.6m(돔 꼭대기)
//  사진(Commons 'Fukuoka City Akarenga Cultural Center the façade … 20250909', 'the low-angle shot of the NW corner …'): 붉은 벽돌 + 흰 화강석 가로띠(辰野式), 2층,
//  북면 중앙 돌출부 위 팔각 드럼 + 녹청 돔 + 랜턴, 북서 모서리 원통 탑 + 원뿔 지붕, 짙은 슬레이트 맨사드 지붕에 녹청 장식·지붕창, 왼쪽 박공 현관과 계단
function buildAkarenga() {
  const P = [[431.3, 170.1], [418.3, 174.8], [421.2, 183.0], [423.3, 182.3], [424.4, 185.6], [427.5, 187.3], [428.3, 189.4], [430.3, 190.4], [432.9, 190.7], [437.9, 190.4], [440.6, 190.6], [441.3, 189.5], [439.5, 187.6], [437.7, 182.4], [435.8, 183.1]];
  const G = groundY, EAVE = 9.5, sg = fkPolyOrient(P);
  const brickSk = { glass: 0x2d353b, wall: 0xb24a31, mull: 0xe9e2d2, punched: true, ww: 1.05, wh: 2.25, sill: 1.05, pitch: 2.6, recess: .28, lit: .45, glow: 0xffd9a0, minLen: 1.4 };
  buildFacadeBldg({ name: 'Akarenga', vols: [{ poly: P, y0: 0, y1: EAVE, parapet: 0, floors: [{ h: 4.8 }, { h: 4.7 }], skin: brickSk, seed: 71 }] });
  const stone = new THREE.MeshStandardMaterial({ color: 0xe6dfcf, roughness: .75 }), granite = new THREE.MeshStandardMaterial({ color: 0x9c9a92, roughness: .85 });
  const slate = new THREE.MeshStandardMaterial({ color: 0x3e464b, roughness: .7, metalness: .15, side: THREE.DoubleSide }), copper = new THREE.MeshStandardMaterial({ color: 0x5d9e86, roughness: .55, metalness: .35, side: THREE.DoubleSide });
  const brick = new THREE.MeshStandardMaterial({ color: 0xb24a31, roughness: .85 });
  const add = (m) => { m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  // 흰 화강석 가로띠·굵은 처마돌림띠 + 회색 기단 (변마다 바깥으로 살짝 돌출)
  const bands = [[0, 1.0, .12, granite], [1.0, 1.22, .1, stone], [2.05, 2.17, .06, stone], [3.35, 3.47, .06, stone], [4.55, 4.95, .12, stone], [5.85, 5.97, .06, stone], [7.1, 7.22, .06, stone], [8.65, 9.5, .22, stone]];
  for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < .3) continue; const tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg;
    for (const [y0, y1, d, m] of bands) { const b = add(new THREE.Mesh(new THREE.BoxGeometry(L + d * 2, y1 - y0, d * 2), m)); b.position.set((x1 + x2) / 2 + nx * d * .5, G + (y0 + y1) / 2, (z1 + z2) / 2 + nz * d * .5); b.rotation.y = Math.atan2(nx, nz); }
    // 흰 돌 기둥(필라스터): 모서리와 긴 변의 2.6m 간격 창 사이마다 하나 건너
    const n = Math.max(1, Math.floor(L / 2.6)), w = L / n; for (let k = 0; k <= n; k += (L > 6 ? 2 : 1)) { const s = k * w; const p = add(new THREE.Mesh(new THREE.BoxGeometry(.55, EAVE - 1.0, .14), stone)); p.position.set(x1 + tx * s + nx * .07, G + 1.0 + (EAVE - 1.0) / 2, z1 + tz * s + nz * .07); p.rotation.y = Math.atan2(nx, nz); } }
  // 맨사드 지붕: 처마에서 2.9m 올라가며 중심 쪽으로 0.7배 축소, 녹청 마루 장식
  const c = [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
  const top = P.map(p => [c[0] + (p[0] - c[0]) * .62, c[1] + (p[1] - c[1]) * .62]);
  { const pos = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], d = top[(i + 1) % P.length], e = top[i]; pos.push(a[0], G + EAVE, a[1], b[0], G + EAVE, b[1], d[0], G + EAVE + 2.9, d[1], a[0], G + EAVE, a[1], d[0], G + EAVE + 2.9, d[1], e[0], G + EAVE + 2.9, e[1]); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); add(new THREE.Mesh(g, slate));
    const cap = new THREE.ShapeGeometry(new THREE.Shape(top.map(([x, z]) => new THREE.Vector2(x, -z)))); cap.rotateX(-Math.PI / 2); const cm = add(new THREE.Mesh(cap, slate)); cm.position.y = G + EAVE + 2.9;
    for (let i = 0; i < top.length; i++) { const a = top[i], b = top[(i + 1) % top.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .3) continue; const r = add(new THREE.Mesh(new THREE.BoxGeometry(L, .25, .25), copper)); r.position.set((a[0] + b[0]) / 2, G + EAVE + 3.0, (a[1] + b[1]) / 2); r.rotation.y = Math.atan2(-(b[1] - a[1]), b[0] - a[0]); } }
  // 녹청 지붕창(도머): 북면·서면 처마 위
  const dormer = (x, z, nx, nz) => { const ry = Math.atan2(nx, nz); const b = add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.6, 1.4), copper)); b.position.set(x - nx * .6, G + EAVE + .8, z - nz * .6); b.rotation.y = ry;
    const tri = new THREE.Shape([new THREE.Vector2(-.95, 0), new THREE.Vector2(.95, 0), new THREE.Vector2(0, 1.1)]); const tg = new THREE.ExtrudeGeometry(tri, { depth: 1.5, bevelEnabled: false }); tg.translate(0, 0, -.75); const t = add(new THREE.Mesh(tg, copper)); t.position.set(x - nx * .6, G + EAVE + 1.6, z - nz * .6); t.rotation.y = ry;
    const w = add(new THREE.Mesh(new THREE.BoxGeometry(.7, .9, .05), new THREE.MeshStandardMaterial({ color: 0x23292d, roughness: .2 }))); w.position.set(x + nx * .13, G + EAVE + .85, z + nz * .13); w.rotation.y = ry; };
  dormer(422.6, 184.6, -.6, .8); dormer(435.4, 190.1, 0, 1); dormer(438.6, 185.2, .95, -.3); dormer(434.3, 176.4, .95, -.33);
  // 중앙 돔: 북면 돌출부(430.3~432.9) 뒤쪽, 팔각 드럼 + 흰 기둥 + 녹청 돔 + 랜턴 + 피뢰침
  { const x = 431.5, z = 187.6; const drum = add(new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.6, 2.6, 8), brick)); drum.position.set(x, G + EAVE + 2.9 + 1.3, z);
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2 + Math.PI / 8; const col = add(new THREE.Mesh(new THREE.BoxGeometry(.35, 2.6, .35), stone)); col.position.set(x + Math.cos(a) * 2.55, G + EAVE + 2.9 + 1.3, z + Math.sin(a) * 2.55); }
    const rim = add(new THREE.Mesh(new THREE.CylinderGeometry(2.85, 2.85, .3, 8), copper)); rim.position.set(x, G + EAVE + 5.6, z);
    const dome = add(new THREE.Mesh(new THREE.SphereGeometry(2.55, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), copper)); dome.scale.y = 1.1; dome.position.set(x, G + EAVE + 5.7, z);
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2 + Math.PI / 8; for (let q = 0; q < 6; q++) { const t = q / 6 * Math.PI / 2, r = 2.6 * Math.cos(t) + .02, yy = 2.6 * 1.1 * Math.sin(t); const rb = add(new THREE.Mesh(new THREE.BoxGeometry(.14, .55, .14), copper)); rb.position.set(x + Math.cos(a) * r, G + EAVE + 5.7 + yy + .2, z + Math.sin(a) * r); rb.rotation.y = -a; rb.rotation.z = 0; } } // 돔 갈빗대
    const lan = add(new THREE.Mesh(new THREE.CylinderGeometry(.75, .8, 1.3, 8), copper)); lan.position.set(x, G + EAVE + 8.7, z);
    const ld = add(new THREE.Mesh(new THREE.SphereGeometry(.8, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), copper)); ld.position.set(x, G + EAVE + 9.35, z);
    const fin = add(new THREE.Mesh(new THREE.CylinderGeometry(.03, .05, 1.6, 6), new THREE.MeshStandardMaterial({ color: 0x333333 }))); fin.position.set(x, G + EAVE + 10.6, z); }
  // 북서 원통 탑: 벽돌 + 흰 띠, 원뿔 슬레이트 지붕 + 녹청 꼭대기
  { const x = 440.0, z = 189.4, r = 1.85, H = 11.8; const tw = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, H, 20), brick)); tw.position.set(x, G + H / 2, z);
    for (const [y0, y1] of [[0, 1.0], [1.0, 1.22], [4.55, 4.95], [8.65, 9.5], [11.3, 11.8]]) { const b = add(new THREE.Mesh(new THREE.CylinderGeometry(r + .1, r + .1, y1 - y0, 20), y0 === 0 ? granite : stone)); b.position.set(x, G + (y0 + y1) / 2, z); }
    for (let k = 0; k < 3; k++) for (const y of [2.2, 6.3, 10.0]) { const a = Math.PI * (.15 + k * .35); const w = add(new THREE.Mesh(new THREE.BoxGeometry(.75, y > 9 ? .9 : 1.9, .1), new THREE.MeshStandardMaterial({ color: 0x2d353b, roughness: .25 }))); w.position.set(x + Math.cos(a) * (r + .03), G + y + .5, z + Math.sin(a) * (r + .03)); w.rotation.y = Math.PI / 2 - a; }
    const cone = add(new THREE.Mesh(new THREE.ConeGeometry(r + .35, 4.6, 20), slate)); cone.position.set(x, G + H + 2.3, z);
    const tip = add(new THREE.Mesh(new THREE.SphereGeometry(.32, 8, 6), copper)); tip.position.set(x, G + H + 4.7, z);
    const fin = add(new THREE.Mesh(new THREE.CylinderGeometry(.03, .04, 1.4, 6), new THREE.MeshStandardMaterial({ color: 0x333333 }))); fin.position.set(x, G + H + 5.5, z); }
  // 현관: 북면 동쪽 박공 포치 + 돌계단 (사진 왼쪽)
  { const x = 425.6, z = 187.2, nx = -.48, nz = .88, ry = Math.atan2(nx, nz);
    for (const s of [-1, 1]) { const col = add(new THREE.Mesh(new THREE.BoxGeometry(.45, 3.6, .45), stone)); col.position.set(x + nz * s * 1.1 + nx * 1.0, G + 1.8 + .45, z - nx * s * 1.1 + nz * 1.0); }
    const ent = add(new THREE.Mesh(new THREE.BoxGeometry(2.8, .5, 1.4), stone)); ent.position.set(x + nx * 1.0, G + 4.3, z + nz * 1.0); ent.rotation.y = ry;
    const tri = new THREE.Shape([new THREE.Vector2(-1.5, 0), new THREE.Vector2(1.5, 0), new THREE.Vector2(0, 1.2)]); const tg = new THREE.ExtrudeGeometry(tri, { depth: 1.4, bevelEnabled: false }); tg.translate(0, 0, -.7); const t = add(new THREE.Mesh(tg, stone)); t.position.set(x + nx * 1.0, G + 4.55, z + nz * 1.0); t.rotation.y = ry;
    for (let k = 0; k < 4; k++) { const st = add(new THREE.Mesh(new THREE.BoxGeometry(3.2, .15, .35), granite)); st.position.set(x + nx * (2.0 + k * .32), G + .45 - k * .15, z + nz * (2.0 + k * .32)); st.rotation.y = ry; }
    const door = add(new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.6, .06), new THREE.MeshStandardMaterial({ color: 0x3f5a46, roughness: .5 }))); door.position.set(x + nx * .05, G + 1.0 + 1.3, z + nz * .05); door.rotation.y = ry; }
}
// ------------------------------------------------------------ 旧福岡県公会堂貴賓館 (1910, 프랑스 르네상스 양식, 重要文化財) — 天神中央公園
//  외곽: OSM way 219831912 / 높이: PLATEAU 최고점 11.8m(지붕)
//  사진(Commons 'Kihinkan Hall … 20180503-1', '… 1', '… Distinguished Guest House … 20221129'): 회베이지 회벽 2층 + 녹색 필라스터·창틀·돌림띠, 짙은 슬레이트 맨사드 지붕과 녹청 지붕 장식,
//  정면 중앙 열주 현관(위 발코니 난간), 정면 왼쪽 모서리 팔각 탑 + 뾰족 슬레이트 첨탑(둥근 창)
//  방향: 정면 = 공원 잔디 광장 쪽(서), 현관 = 서변 가운데 오목한 곳, 탑 = 북서 모서리 (배치에서 판단 — 사진의 탑 왼쪽·현관 가운데와 일치)
function buildKihinkan() {
  const P = [[196.9, -2.7], [207.3, 8.4], [202.5, 12.9], [207.3, 17.9], [198.0, 26.6], [193.5, 21.7], [186.9, 27.8], [176.5, 16.8], [182.9, 10.9], [178.3, 6.0], [187.5, -2.5], [191.8, 2.1]];
  const G = groundY, EAVE = 9.0, sg = fkPolyOrient(P);
  buildFacadeBldg({ name: 'Kihinkan', vols: [{ poly: P, y0: 0, y1: EAVE, parapet: 0, floors: [{ h: 4.6 }, { h: 4.4 }], skin: { glass: 0x2f3a3d, wall: 0xa9a494, mull: 0x5d8c76, punched: true, ww: 1.0, wh: 2.35, sill: .9, pitch: 2.2, recess: .22, lit: .5, glow: 0xffe0b0, minLen: 1.6 }, seed: 81 }] });
  const green = new THREE.MeshStandardMaterial({ color: 0x5d8c76, roughness: .55 }), base = new THREE.MeshStandardMaterial({ color: 0xd8cfba, roughness: .8 }), wall = new THREE.MeshStandardMaterial({ color: 0xa9a494, roughness: .85 });
  const slate = new THREE.MeshStandardMaterial({ color: 0x3b4246, roughness: .7, side: THREE.DoubleSide }), copper = new THREE.MeshStandardMaterial({ color: 0x6aa48d, roughness: .5, metalness: .3 }), white = new THREE.MeshStandardMaterial({ color: 0xece8de, roughness: .6 });
  const add = m => { m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); const tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sg, nz = -tx * sg;
    for (const [y0, y1, d, m] of [[0, .85, .1, base], [4.45, 4.75, .08, green], [8.55, 9.0, .18, green]]) { const b = add(new THREE.Mesh(new THREE.BoxGeometry(L + d * 2, y1 - y0, d * 2), m)); b.position.set((x1 + x2) / 2 + nx * d * .5, G + (y0 + y1) / 2, (z1 + z2) / 2 + nz * d * .5); b.rotation.y = Math.atan2(nx, nz); }
    for (const s of [0, L]) { const p = add(new THREE.Mesh(new THREE.BoxGeometry(.5, EAVE - .85, .12), green)); p.position.set(x1 + tx * s + nx * .06, G + .85 + (EAVE - .85) / 2, z1 + tz * s + nz * .06); p.rotation.y = Math.atan2(nx, nz); } }
  // 맨사드 지붕 + 녹청 지붕 장식(크레스팅)
  const c = [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length]; const top = P.map(p => [c[0] + (p[0] - c[0]) * .6, c[1] + (p[1] - c[1]) * .6]); const RH = 2.8;
  { const pos = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], d = top[(i + 1) % P.length], e = top[i]; pos.push(a[0], G + EAVE, a[1], b[0], G + EAVE, b[1], d[0], G + EAVE + RH, d[1], a[0], G + EAVE, a[1], d[0], G + EAVE + RH, d[1], e[0], G + EAVE + RH, e[1]); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); add(new THREE.Mesh(g, slate));
    const cap = new THREE.ShapeGeometry(new THREE.Shape(top.map(([x, z]) => new THREE.Vector2(x, -z)))); cap.rotateX(-Math.PI / 2); add(new THREE.Mesh(cap, slate)).position.y = G + EAVE + RH;
    for (let i = 0; i < top.length; i++) { const a = top[i], b = top[(i + 1) % top.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); const r = add(new THREE.Mesh(new THREE.BoxGeometry(L, .12, .12), copper)); r.position.set((a[0] + b[0]) / 2, G + EAVE + RH + .55, (a[1] + b[1]) / 2); r.rotation.y = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      for (let s = 0; s < L; s += .7) { const p = add(new THREE.Mesh(new THREE.BoxGeometry(.05, .55, .05), copper)); p.position.set(a[0] + (b[0] - a[0]) * s / L, G + EAVE + RH + .28, a[1] + (b[1] - a[1]) * s / L); } } }
  // 지붕창 2개 + 굴뚝
  for (const [x, z] of [[196, 14], [186, 10]]) { const d = add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.3, 1.3), wall)); d.position.set(x, G + EAVE + 1.4, z); const cp = add(new THREE.Mesh(new THREE.ConeGeometry(1.0, .7, 4), slate)); cp.position.set(x, G + EAVE + 2.4, z); cp.rotation.y = Math.PI / 4; }
  // 북서 모서리 팔각 탑 + 첨탑(둥근 창)
  { const x = 197.4, z = 25.4, r = 2.1, H = 11.6; add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, H, 8), wall)).position.set(x, G + H / 2, z);
    for (const [y0, y1, m] of [[0, .85, base], [4.45, 4.75, green], [8.55, 9.0, green], [11.2, 11.6, green]]) add(new THREE.Mesh(new THREE.CylinderGeometry(r + .08, r + .08, y1 - y0, 8), m)).position.set(x, G + (y0 + y1) / 2, z);
    for (let k = 0; k < 3; k++) { const a = Math.PI * (-.1 + k * .3); const o = add(new THREE.Mesh(new THREE.TorusGeometry(.32, .07, 6, 14), white)); o.position.set(x + Math.cos(a) * (r + .05), G + 10.1, z + Math.sin(a) * (r + .05)); o.rotation.y = Math.PI / 2 - a;
      const w = add(new THREE.Mesh(new THREE.CircleGeometry(.3, 14), new THREE.MeshStandardMaterial({ color: 0x2f3a3d }))); w.position.copy(o.position); w.rotation.y = Math.PI / 2 - a; }
    add(new THREE.Mesh(new THREE.ConeGeometry(r + .3, 4.8, 8), slate)).position.set(x, G + H + 2.4, z); add(new THREE.Mesh(new THREE.CylinderGeometry(.03, .05, 1.2, 6), copper)).position.set(x, G + H + 5.3, z); }
  // 서변 가운데 열주 현관(포르트코셰) + 2층 발코니 난간
  { const a = P[1], b = P[3], m = P[2], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = tz * sg, nz = -tx * sg, ry = Math.atan2(nx, nz);
    const deck = add(new THREE.Mesh(new THREE.BoxGeometry(L - 1.2, .45, 4.8), white)); deck.position.set(mx + nx * 0 - (mx - m[0]) * .5 + nx * .2, G + 4.6, mz - (mz - m[1]) * .5 + nz * .2); deck.rotation.y = ry;
    for (const s of [-1, -.4, .4, 1]) { const col = add(new THREE.Mesh(new THREE.CylinderGeometry(.28, .32, 4.4, 12), white)); col.position.set(mx + tx * s * (L / 2 - 1.0) - nx * .35, G + 2.2, mz + tz * s * (L / 2 - 1.0) - nz * .35); }
    for (let s = -L / 2 + .9; s <= L / 2 - .9; s += .35) { const bal = add(new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, .8, 6), white)); bal.position.set(mx + tx * s - nx * .3, G + 5.25, mz + tz * s - nz * .3); }
    const rail = add(new THREE.Mesh(new THREE.BoxGeometry(L - 1.4, .12, .2), white)); rail.position.set(mx - nx * .3, G + 5.7, mz - nz * .3); rail.rotation.y = ry;
    const door = add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 3.0, .06), new THREE.MeshStandardMaterial({ color: 0x5a3f2b, roughness: .6, emissive: 0xffcc88, emissiveIntensity: 0 }))); door.position.set(m[0] + nx * .05, G + 1.5 + .85, m[1] + nz * .05); door.rotation.y = ry; }
}
// ------------------------------------------------------------ 博多千年門 (2014, 承天寺通り) — 四脚門, 노송나무 목재, 회색 기와 맞배지붕
//  외곽: OSM way 611032667(지붕 윤곽 10.3×7.7m) / 높이: PLATEAU 최고점 7.1m
//  사진(Commons 'Hakata Sennen no Mon the close view of the front side … 20230907', '… the SW side …'): 굵은 원기둥 2 + 보조 각기둥 4, 꿰뚫이보 2단, 처마 아래 흰 서까래 끝 띠, 가운데 편액 '博多千年門'(오른쪽→왼쪽), 활짝 열린 두 짝 문
function buildSennenmon() {
  const Q = [[-979.6, 323.9], [-985.0, 329.4], [-992.4, 322.2], [-987.0, 316.7]], G = groundY;
  const c = [Q.reduce((s, p) => s + p[0], 0) / 4, Q.reduce((s, p) => s + p[1], 0) / 4];
  const dL = Math.hypot(Q[1][0] - Q[0][0], Q[1][1] - Q[0][1]), rL = Math.hypot(Q[2][0] - Q[1][0], Q[2][1] - Q[1][1]);
  const d = [(Q[1][0] - Q[0][0]) / dL, (Q[1][1] - Q[0][1]) / dL], r = [(Q[2][0] - Q[1][0]) / rL, (Q[2][1] - Q[1][1]) / rL]; // d = 통로 방향, r = 용마루 방향
  const at = (sr, sd) => [c[0] + r[0] * sr + d[0] * sd, c[1] + r[1] * sr + d[1] * sd];
  const ry = Math.atan2(r[0], r[1]); // 로컬 z = r 방향
  const wood = new THREE.MeshStandardMaterial({ color: 0xb46a3c, roughness: .7 }), woodD = new THREE.MeshStandardMaterial({ color: 0x8a4d2b, roughness: .75 }), tile = new THREE.MeshStandardMaterial({ color: 0x585e63, roughness: .6, metalness: .2, side: THREE.DoubleSide }), white = new THREE.MeshStandardMaterial({ color: 0xf1eee6, roughness: .6 }), stone = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: .9 });
  const add = (g, m, p, y, rot = ry) => { const o = new THREE.Mesh(g, m); o.position.set(p[0], G + y, p[1]); o.rotation.y = rot; o.castShadow = o.receiveShadow = true; scene.add(o); return o; };
  // 기둥: 굵은 원기둥 2(문기둥), 앞뒤 보조 각기둥 4, 초석
  for (const s of [-1, 1]) { add(new THREE.CylinderGeometry(.32, .34, 4.7, 16), wood, at(s * 1.9, 0), 2.35); add(new THREE.CylinderGeometry(.5, .55, .35, 12), stone, at(s * 1.9, 0), .17);
    for (const t of [-1, 1]) { add(new THREE.BoxGeometry(.28, 4.1, .28), wood, at(s * 1.9, t * 1.7), 2.05); add(new THREE.BoxGeometry(.45, .3, .45), stone, at(s * 1.9, t * 1.7), .15); } }
  // 보: 문기둥 사이 2단 꿰뚫이보 + 앞뒤 연결보 + 처마도리
  for (const y of [3.35, 4.45]) add(new THREE.BoxGeometry(.32, .38, 4.6), wood, at(0, 0), y);
  for (const s of [-1, 1]) for (const y of [2.9, 4.0]) add(new THREE.BoxGeometry(.22, .26, 3.8), woodD, at(s * 1.9, 0), y, ry + Math.PI / 2);
  for (const t of [-1, 1]) add(new THREE.BoxGeometry(.3, .32, 5.2), wood, at(0, t * 1.7), 4.25);
  // 편액: 가운데 위, 앞뒤 양면 — 오른쪽→왼쪽 읽기
  for (const t of [-1, 1]) { const p = at(0, t * .2); add(new THREE.BoxGeometry(.08, .55, 1.6), woodD, p, 3.9);
    const cv = document.createElement('canvas'), g = cv.getContext('2d'); g.font = '700 120px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; cv.width = Math.ceil(g.measureText('門年千多博').width) + 30; cv.height = 156; g.font = '700 120px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; g.fillStyle = '#2a1a10'; g.textBaseline = 'middle'; g.fillText('門年千多博', 15, 78);
    const m = logo3D(cv, { h: .42, depth: .02, res: 80, dayEI: .1 }); if (m) mountLogo(m, p[0] + d[0] * t * .05, G + 3.9, p[1] + d[1] * t * .05, d[0] * t, d[1] * t); }
  // 문짝: 문기둥에 붙어 안쪽으로 활짝 열림
  for (const s of [-1, 1]) { const p = at(s * 1.75 - s * .02, .45); add(new THREE.BoxGeometry(.08, 3.0, .9), woodD, p, 1.7, ry + Math.PI / 2 + s * .12); }
  // 맞배지붕: 처마 5.3m → 용마루 7.0m, 오목한 곡선 단면을 r 방향으로 압출 + 기와골 줄무늬 + 용마루 + 귀면기와
  const half = dL / 2 + .1, prof = []; for (let k = 0; k <= 24; k++) { const x = -half + 2 * half * k / 24, u = 1 - Math.abs(x) / half; prof.push([x, 5.25 + 1.75 * Math.pow(u, 1.6)]); }
  const sh = new THREE.Shape(prof.map(([x, y]) => new THREE.Vector2(x, y)).concat(prof.slice().reverse().map(([x, y]) => new THREE.Vector2(x, y - .32)))); // 두께 0.32m 곡면 지붕판
  const rg = new THREE.ExtrudeGeometry(sh, { depth: rL + .3, bevelEnabled: false, curveSegments: 1 }); rg.translate(0, 0, -(rL + .3) / 2); // 로컬: x = d, y = 높이, z = r
  { const o = new THREE.Mesh(rg, tile); o.position.set(c[0], G, c[1]); o.rotation.y = ry; o.castShadow = true; scene.add(o);
    const n = Math.floor((rL + .3) / .32); for (let k = 0; k <= n; k++) for (const sgn of [-1, 1]) { const z = -(rL + .3) / 2 + k * (rL + .3) / n; const ridge = new THREE.Mesh(new THREE.CylinderGeometry(.06, .06, half * 1.05, 6), tile); const ang = Math.atan2(1.75, half);
      ridge.position.set(c[0] + r[0] * z + d[0] * sgn * half * .5, G + 5.3 + .9, c[1] + r[1] * z + d[1] * sgn * half * .5); ridge.rotation.order = 'YXZ'; ridge.rotation.y = ry; ridge.rotation.z = sgn * (Math.PI / 2 - ang); scene.add(ridge); } }
  { const sw = new THREE.Shape(prof.map(([x, y]) => new THREE.Vector2(x * .97, y - .33)).concat(prof.slice().reverse().map(([x, y]) => new THREE.Vector2(x * .97, y - .45)))); const wg = new THREE.ExtrudeGeometry(sw, { depth: rL + .1, bevelEnabled: false, curveSegments: 1 }); wg.translate(0, 0, -(rL + .1) / 2); const o = new THREE.Mesh(wg, wood); o.position.set(c[0], G, c[1]); o.rotation.y = ry; scene.add(o); } // 처마 밑 서까래면(목재)
  add(new THREE.BoxGeometry(.45, .45, rL + .7), tile, at(0, 0), 7.15);
  for (const s of [-1, 1]) add(new THREE.BoxGeometry(.5, .75, .35), tile, at(s * (rL / 2 + .35), 0), 7.35);
  for (const t of [-1, 1]) add(new THREE.BoxGeometry(.05, .2, rL + .2), white, at(0, t * (half - .25)), 4.95); // 처마 아래 흰 띠
}
// ------------------------------------------------------------ 일본 전통 건축 공용 부품 (신사·사찰): 휜 지붕(맞배/팔작), 도리이, 석등, 깃발
//  로컬 좌표: s = 정면(f) 방향, t = 왼쪽 법선 n = (-fz, fx) 방향, y = 지면 위 높이
function jpFrame(c, f) { const L = Math.hypot(f[0], f[1]); f = [f[0] / L, f[1] / L]; const n = [-f[1], f[0]];
  return { c, f, n, ry: Math.atan2(f[0], f[1]), at: (s, t) => [c[0] + f[0] * s + n[0] * t, c[1] + f[1] * s + n[1] * t] }; }
const JP_TEX = {};
function jpStripeTex(key, base, line, period = 64) { // 기와골·동판 이음줄: 세로 줄무늬 1칸짜리 텍스처(u 방향 반복)
  if (JP_TEX[key]) return JP_TEX[key];
  const c = document.createElement('canvas'); c.width = 32; c.height = 8; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 32, 0); gr.addColorStop(0, line); gr.addColorStop(.18, base); gr.addColorStop(.55, base); gr.addColorStop(.82, shade(base, .9)); gr.addColorStop(1, line); g.fillStyle = gr; g.fillRect(0, 0, 32, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return (JP_TEX[key] = t); }
function jpRoofMats(kind) { // tile = 회색 기와, copper = 녹청 동판, copperDark = 회녹색(오래된 동판)
  const k = 'm_' + kind; if (JP_TEX[k]) return JP_TEX[k];
  const spec = { tile: ['#66625d', '#3f3c39', .75, .08], copper: ['#6fa58f', '#557f6e', .5, .35], copperGrey: ['#7f8c86', '#606a66', .55, .3] }[kind];
  const top = new THREE.MeshStandardMaterial({ map: jpStripeTex(kind, spec[0], spec[1]), roughness: spec[2], metalness: spec[3], side: THREE.DoubleSide });
  const soffit = new THREE.MeshStandardMaterial({ color: 0x7a5236, roughness: .8, side: THREE.DoubleSide });
  return (JP_TEX[k] = { top, soffit, ridge: new THREE.MeshStandardMaterial({ color: new THREE.Color(spec[1]), roughness: .6, metalness: spec[3] }) }); }
// 휜 지붕. F: jpFrame, ridge: 'f'(용마루가 정면 방향 = 妻入り) | 't'(용마루가 옆 방향 = 平入り)
//  o: { s0, t0 (중심 오프셋), hl (용마루 방향 반길이, 처마 포함), hw (가로 반폭, 처마 포함), y0 처마, yr 용마루, type 'kiri'|'iri', irL/irW (팔작 꺾임선 비율), y1 (팔작 꺾임 높이), th 두께, mats, gable 박공면 재질 }
function jpRoof(grp, F, o) {
  const G = groundY, m = o.mats, th = o.th ?? .35, ex = o.exp ?? 1.6, N = 10;
  const ax = o.ridge === 'f' ? F.f : F.n, bx = o.ridge === 'f' ? F.n : F.f; const cc = F.at(o.s0 || 0, o.t0 || 0);
  const P = (u, v, y) => [cc[0] + ax[0] * u + bx[0] * v, G + y, cc[1] + ax[1] * u + bx[1] * v];
  const top = [], uvT = [], bot = [], edge = [];
  const q = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  const quv = (u1, w1, u2, w2) => uvT.push(u1, w1, u2, w1, u2, w2, u1, w1, u2, w2, u1, w2);
  const per = o.period ?? .33;
  if (o.type === 'iri') { // 아래쪽 우진각 치마 + 위쪽 맞배
    const hlI = o.hl * (o.irL ?? .62), hwI = o.hw * (o.irW ?? .42), y1 = o.y1 ?? (o.y0 + (o.yr - o.y0) * .45);
    const ring = k => { const t = k / N, hl = o.hl + (hlI - o.hl) * t, hw = o.hw + (hwI - o.hw) * t, y = o.y0 + (y1 - o.y0) * Math.pow(t, ex) + (1 - t) * (1 - t) * (o.lift ?? .25) * 0; return [hl, hw, y]; };
    for (let k = 0; k < N; k++) { const [l0, w0, y0] = ring(k), [l1, w1, y1b] = ring(k + 1);
      const sides = [[[-l0, -w0], [l0, -w0], [l1, -w1], [-l1, -w1]], [[l0, w0], [-l0, w0], [-l1, w1], [l1, w1]], [[l0, -w0], [l0, w0], [l1, w1], [l1, -w1]], [[-l0, w0], [-l0, -w0], [-l1, -w1], [-l1, w1]]];
      for (let si = 0; si < 4; si++) { const sd = sides[si], a = P(sd[0][0], sd[0][1], y0), b = P(sd[1][0], sd[1][1], y0), c = P(sd[2][0], sd[2][1], y1b), d = P(sd[3][0], sd[3][1], y1b); q(top, a, b, c, d);
        const ax2 = si < 2 ? 0 : 1, U = pt => pt[ax2] / per; // 기와골이 처마선과 직각으로 곧게(변 방향 좌표로 u)
        uvT.push(U(sd[0]), k * .3, U(sd[1]), k * .3, U(sd[2]), (k + 1) * .3, U(sd[0]), k * .3, U(sd[2]), (k + 1) * .3, U(sd[3]), (k + 1) * .3);
        q(bot, [a[0], a[1] - th, a[2]], [b[0], b[1] - th, b[2]], [c[0], c[1] - th, c[2]], [d[0], d[1] - th, d[2]]); } }
    // 처마 끝 두께면
    const R0 = [[-o.hl, -o.hw], [o.hl, -o.hw], [o.hl, o.hw], [-o.hl, o.hw]]; for (let i = 0; i < 4; i++) { const [u1, v1] = R0[i], [u2, v2] = R0[(i + 1) % 4]; q(edge, P(u1, v1, o.y0 - th), P(u2, v2, o.y0 - th), P(u2, v2, o.y0), P(u1, v1, o.y0)); }
    // 위쪽 맞배(꺾임선에서 용마루까지): 가로 단면 곡선을 용마루 방향으로
    const hlG = hlI + .25, hwG = hwI + .5, yb = y1 - .15;
    for (const sg of [-1, 1]) for (let k = 0; k < N; k++) { const u0 = k / N, u1 = (k + 1) / N; const v0 = sg * hwG * (1 - u0), v1 = sg * hwG * (1 - u1), ya = yb + (o.yr - yb) * Math.pow(u0, ex * .8), yb2 = yb + (o.yr - yb) * Math.pow(u1, ex * .8);
      q(top, P(-hlG, v0, ya), P(hlG, v0, ya), P(hlG, v1, yb2), P(-hlG, v1, yb2)); quv(0, k * .3, 2 * hlG / per, (k + 1) * .3);
      q(bot, P(-hlG, v0, ya - th), P(hlG, v0, ya - th), P(hlG, v1, yb2 - th), P(-hlG, v1, yb2 - th));
      for (const e of [-1, 1]) q(edge, P(e * hlG, v0, ya - th), P(e * hlG, v1, yb2 - th), P(e * hlG, v1, yb2), P(e * hlG, v0, ya)); }
    // 박공(妻) 삼각면: 꺾임선 높이에서 곡선 아래까지
    { const gp = []; for (const e of [-1, 1]) { const uu = e * (hlI - .05); for (let k = 0; k < N; k++) { const a = k / N, b = (k + 1) / N; for (const sg of [-1, 1]) { gp.push(...P(uu, 0, y1 - .1), ...P(uu, sg * hwI * (1 - a), y1 - .1 + (o.yr - y1) * Math.pow(a, ex * .8) - th), ...P(uu, sg * hwI * (1 - b), y1 - .1 + (o.yr - y1) * Math.pow(b, ex * .8) - th)); } } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); g.computeVertexNormals(); const gm = new THREE.Mesh(g, o.gable || m.soffit); gm.material.side = THREE.DoubleSide; grp.add(gm); }
    var ridgeL = 2 * hlG + .3;
  } else { // 맞배: 가로 단면 곡선(처마 → 용마루)을 용마루 방향으로 압출
    for (const sg of [-1, 1]) for (let k = 0; k < N; k++) { const u0 = k / N, u1 = (k + 1) / N; const v0 = sg * o.hw * (1 - u0), v1 = sg * o.hw * (1 - u1), ya = o.y0 + (o.yr - o.y0) * Math.pow(u0, ex), yb = o.y0 + (o.yr - o.y0) * Math.pow(u1, ex);
      q(top, P(-o.hl, v0, ya), P(o.hl, v0, ya), P(o.hl, v1, yb), P(-o.hl, v1, yb)); quv(0, k * .3, 2 * o.hl / per, (k + 1) * .3);
      q(bot, P(-o.hl, v0, ya - th), P(o.hl, v0, ya - th), P(o.hl, v1, yb - th), P(-o.hl, v1, yb - th));
      for (const e of [-1, 1]) q(edge, P(e * o.hl, v0, ya - th), P(e * o.hl, v1, yb - th), P(e * o.hl, v1, yb), P(e * o.hl, v0, ya)); }
    for (const sg of [-1, 1]) q(edge, P(-o.hl, sg * o.hw, o.y0 - th), P(o.hl, sg * o.hw, o.y0 - th), P(o.hl, sg * o.hw, o.y0), P(-o.hl, sg * o.hw, o.y0));
    if (o.gableIn) { const gp = []; const yw = o.wallTop ?? o.y0; for (const e of [-1, 1]) { const uu = e * (o.hl - o.gableIn); for (let k = 0; k < N; k++) { const a = k / N, b = (k + 1) / N; for (const sg of [-1, 1]) { const va = sg * o.hw * (1 - a), vb = sg * o.hw * (1 - b); if (Math.abs(va) > (o.wallHW ?? o.hw)) continue; gp.push(...P(uu, 0, yw), ...P(uu, va, Math.max(yw, o.y0 + (o.yr - o.y0) * Math.pow(a, ex) - th)), ...P(uu, vb, Math.max(yw, o.y0 + (o.yr - o.y0) * Math.pow(b, ex) - th))); } } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); g.computeVertexNormals(); const gm = new THREE.Mesh(g, o.gable || m.soffit); grp.add(gm); }
    var ridgeL = 2 * o.hl + .2;
  }
  const mk = (arr, mat, uv) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); const me = new THREE.Mesh(g, mat); me.castShadow = me.receiveShadow = true; grp.add(me); return me; };
  mk(top, m.top, uvT); mk(bot, m.soffit); mk(edge, m.ridge);
  // 용마루 + 귀면기와(오니가와라)
  const rc = P(0, 0, o.yr + .12), rb = new THREE.Mesh(new THREE.BoxGeometry(o.ridgeW ?? .42, o.ridgeH ?? .42, ridgeL), m.ridge); rb.position.set(rc[0], rc[1], rc[2]); rb.rotation.y = Math.atan2(ax[0], ax[1]); rb.castShadow = true; grp.add(rb);
  if (o.oni !== false) for (const e of [-1, 1]) { const p = P(e * ridgeL / 2, 0, o.yr + .35); const ob = new THREE.Mesh(new THREE.BoxGeometry(.75, .85, .3), m.ridge); ob.position.set(p[0], p[1], p[2]); ob.rotation.y = Math.atan2(ax[0], ax[1]); grp.add(ob); }
  return { P, ridgeL };
}
function jpBox(grp, F, w, h, d, mat, s, t, y, rot = 0) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); const p = F.at(s, t); b.position.set(p[0], groundY + y, p[1]); b.rotation.y = F.ry + rot; b.castShadow = b.receiveShadow = true; grp.add(b); return b; }
function jpCyl(grp, F, r0, r1, h, mat, s, t, y, seg = 14) { const b = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), mat); const p = F.at(s, t); b.position.set(p[0], groundY + y, p[1]); b.castShadow = b.receiveShadow = true; grp.add(b); return b; }
// 明神鳥居: span = 기둥 중심 간격, H = 笠木 윗면 높이. f = 통행 방향
function jpTorii(grp, c, f, span, H, mat, o = {}) {
  const F = jpFrame(c, f), r = o.r ?? H * .052, hs = span / 2;
  for (const sg of [-1, 1]) { jpCyl(grp, F, r * .92, r, H - r * 1.25, mat, 0, sg * hs, (H - r * 1.25) / 2, 18); jpCyl(grp, F, r * 1.35, r * 1.5, .35, mat, 0, sg * hs, .17, 18); }
  jpBox(grp, F, span + r * 6, r * 1.15, r * .8, mat, 0, 0, H * .74); // 貫
  jpBox(grp, F, span + r * 6.5, r * 1.05, r * 1.25, mat, 0, 0, H - r * 1.25 - r * .52); // 島木
  jpBox(grp, F, r * 1.2, H * .26 - r * 2.4, r * .9, mat, 0, 0, (H * .74 + H - r * 1.8) / 2); // 額束
  if (o.plaque) { const b = jpBox(grp, F, r * 2.4, r * 3.2, r * .5, o.plaqueMat || mat, 0, 0, (H * .74 + H - .78) / 2, 0); }
  // 笠木: 양 끝이 휘어 올라간 보 (단면 높이 0.5r·깊이 1.5r)
  const hl = hs + r * 4.2, pos = [], N = 16, hh = r * 1.25, dd = r * 1.6;
  const Y = v => H - hh + (o.sori ?? .32) * Math.pow(Math.abs(v) / hl, 2.4);
  const Pp = (v, y, s) => { const p = F.at(s, v); return [p[0], groundY + y, p[1]]; };
  const qd = (a, b, c2, d) => pos.push(...a, ...b, ...c2, ...a, ...c2, ...d);
  for (let k = 0; k < N; k++) { const v0 = -hl + 2 * hl * k / N, v1 = -hl + 2 * hl * (k + 1) / N, y0 = Y(v0), y1 = Y(v1);
    qd(Pp(v0, y0 + hh, -dd / 2), Pp(v1, y1 + hh, -dd / 2), Pp(v1, y1 + hh, dd / 2), Pp(v0, y0 + hh, dd / 2));
    qd(Pp(v0, y0, dd / 2), Pp(v1, y1, dd / 2), Pp(v1, y1, -dd / 2), Pp(v0, y0, -dd / 2));
    for (const s of [-1, 1]) qd(Pp(v0, y0, s * dd / 2), Pp(v0, y0 + hh, s * dd / 2), Pp(v1, y1 + hh, s * dd / 2), Pp(v1, y1, s * dd / 2)); }
  for (const e of [-1, 1]) { const y = Y(e * hl); qd(Pp(e * hl, y, -dd / 2), Pp(e * hl, y + hh, -dd / 2), Pp(e * hl, y + hh, dd / 2), Pp(e * hl, y, dd / 2)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); const km = new THREE.Mesh(g, o.kasagiMat || mat); km.material.side = THREE.DoubleSide; km.castShadow = true; grp.add(km);
  addCollider(F.at(0, hs)[0], F.at(0, hs)[1], r + .2); addCollider(F.at(0, -hs)[0], F.at(0, -hs)[1], r + .2);
  return F;
}
// 석등(石燈籠): 높이 h. big = 높은 기단 위의 대형 석등(高燈籠)
function jpLantern(grp, x, z, h, ry, mat, lightMat, big) {
  const F = jpFrame([x, z], [Math.sin(ry), Math.cos(ry)]), k = h / 3.1;
  if (big) { jpBox(grp, F, 2.3 * k, .45 * k, 2.3 * k, mat, 0, 0, .22 * k); jpBox(grp, F, 1.75 * k, .4 * k, 1.75 * k, mat, 0, 0, .65 * k); jpBox(grp, F, 1.3 * k, .35 * k, 1.3 * k, mat, 0, 0, 1.02 * k);
    jpCyl(grp, F, .3 * k, .36 * k, 1.1 * k, mat, 0, 0, 1.75 * k, 12); jpBox(grp, F, .95 * k, .22 * k, .95 * k, mat, 0, 0, 2.4 * k); }
  else { jpBox(grp, F, .9 * k, .3 * k, .9 * k, mat, 0, 0, .15 * k); jpCyl(grp, F, .2 * k, .24 * k, 1.5 * k, mat, 0, 0, 1.05 * k, 10); jpBox(grp, F, .75 * k, .2 * k, .75 * k, mat, 0, 0, 1.9 * k); }
  const yb = big ? 2.51 * k : 2.0 * k;
  jpBox(grp, F, .62 * k, .6 * k, .62 * k, mat, 0, 0, yb + .3 * k); jpBox(grp, F, .66 * k, .36 * k, .5 * k, lightMat, 0, 0, yb + .32 * k); jpBox(grp, F, .5 * k, .36 * k, .66 * k, lightMat, 0, 0, yb + .32 * k);
  const ks = new THREE.Mesh(new THREE.ConeGeometry(.78 * k, .5 * k, 4), mat); ks.position.set(x, groundY + yb + .85 * k, z); ks.rotation.y = ry + Math.PI / 4; ks.castShadow = true; grp.add(ks);
  const hj = new THREE.Mesh(new THREE.SphereGeometry(.13 * k, 10, 8), mat); hj.position.set(x, groundY + yb + 1.18 * k, z); grp.add(hj);
  addCollider(x, z, big ? 1.2 * k : .5 * k);
}
function jpNobori(grp, x, z, ry, H, txt, col = '#56307f') { // 장대 + 세로 깃발(사진 속 글자 그대로)
  const c = document.createElement('canvas'); c.width = 128; c.height = 640; const g = c.getContext('2d'); g.fillStyle = col; g.fillRect(0, 0, 128, 640);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 70, 38, 0, 7); g.fill(); g.fillStyle = col; g.beginPath(); g.arc(64, 70, 26, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 70, 12, 0, 7); g.fill();
  g.font = '700 96px "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; [...txt].forEach((ch, i) => g.fillText(ch, 64, 175 + i * 112));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(.035, .04, H, 6), new THREE.MeshStandardMaterial({ color: 0x5a4a3a, roughness: .7 })); pole.position.set(x, groundY + H / 2, z); grp.add(pole);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(.62, 3.1), new THREE.MeshStandardMaterial({ map: t, roughness: .9, side: THREE.DoubleSide })); const ox = Math.cos(ry) * .34, oz = -Math.sin(ry) * .34; fl.position.set(x + ox, groundY + H - 1.75, z + oz); fl.rotation.y = ry; grp.add(fl);
}
// 다각형 평면 메쉬(지면 위 높이 y) — 포장·자갈·잔디
// 직접 만든 바닥(광장·공원 포장 등)은 그 밑의 OSM 바닥층(도로 -3·잔디 -1.5·보행 광장 -1)보다 항상 앞에 그려지게: 높이 차(수 cm)만으로는 멀리서 밀려 아래층 무늬가 비쳤음
const HERO_GROUND_PO = { polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 };
const _kgPO = new WeakMap();
function kgGroundMat(mat, y) { if (mat.polygonOffset || mat.transparent) return mat; const r = Math.round(y * 100); let byR = _kgPO.get(mat); if (!byR) _kgPO.set(mat, byR = new Map()); let m = byR.get(r); // 위층일수록 더 앞으로(같은 자리 여러 겹도 순서 유지)
  if (!m) { m = mat.clone(); m.polygonOffset = true; m.polygonOffsetFactor = m.polygonOffsetUnits = -(4 + r * .5); byR.set(r, m); } return m; }
function kgFlat(grp, P, mat, y, uvS = 2) { const tris = triPoly([P]); const m = meshFromTris(tris, y < .3 ? kgGroundMat(mat, y) : mat, uvS, groundY + y); m.receiveShadow = true; grp.add(m); return m; }
function kgTex(key, draw, w = 256, h = 256) { if (JP_TEX[key]) return JP_TEX[key]; const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return (JP_TEX[key] = t); }
function kgInPoly(x, z, P) { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; }
// 각 변을 바깥쪽으로 d[i]만큼 민 다각형(변 방향 유지, 이웃 변과의 교점)
function kgOffsetPoly(P, d) { const n = P.length, sg = fkPolyOrient(P), L = [];
  for (let i = 0; i < n; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % n], l = Math.hypot(x2 - x1, z2 - z1) || 1, tx = (x2 - x1) / l, tz = (z2 - z1) / l, nx = tz * sg, nz = -tx * sg, o = typeof d === 'number' ? d : d[i]; L.push([x1 + nx * o, z1 + nz * o, tx, tz]); }
  const out = []; for (let i = 0; i < n; i++) { const a = L[(i + n - 1) % n], b = L[i], la = Math.hypot(P[i][0] - P[(i + n - 1) % n][0], P[i][1] - P[(i + n - 1) % n][1]);
    const ae = [a[0] + a[2] * la, a[1] + a[3] * la]; // 이전 변의 끝점(밀린 위치)
    const lim = 2.5 * Math.max(Math.abs(typeof d === 'number' ? d : d[i]), Math.abs(typeof d === 'number' ? d : d[(i + n - 1) % n])) + .05;
    const den = a[2] * b[3] - a[3] * b[2]; let p = null;
    if (Math.abs(den) > 1e-6) { const t = ((b[0] - a[0]) * b[3] - (b[1] - a[1]) * b[2]) / den; p = [a[0] + a[2] * t, a[1] + a[3] * t]; }
    if (!p || Math.hypot(p[0] - P[i][0], p[1] - P[i][1]) > lim) p = [(ae[0] + b[0]) / 2, (ae[1] + b[1]) / 2]; // 거의 평행한 변: 교점이 멀리 튀지 않게 두 끝점 중간
    out.push(p); }
  return out; }

// ------------------------------------------------------------ 警固公園 (2012 재정비) + 警固神社 + 社務所ビル(2023, 地上9F)
//  배치: OSM(공원 33111606·신사 경내 370418282·본전 210412520·神門·透塀 210412527/210412530·神徳殿 210412526·鳥居 노드/웨이·手水舎 1271463877·社務所ビル 1249157850·稲荷 1271602337)
//  잔디 언덕·수목 위치: 국토지리원 항공사진(seamlessphoto z18, 0.5m/px)에서 식생 마스크 → 수관 중심/반경 추출
//  형태: Commons 사진(Kego Park … 20231114/20241031, Kego Shrine the honden and haiden / the façade of the haiden / the outside of the shinmon / the torii and Kego Sandō / the shintoku-den / Kego-jinja Shamusho Bldg …)
//  社務所ビル: 福岡市 CASBEE 공개자료 '警固神社社務所ビル増築工事 地上9F S造 건축면적 970㎡' + PLATEAU 최고점 35.9m
const KG_PARK = [[648.0, -292.2], [581.0, -383.7], [701.3, -419.9], [703.1, -414.1], [706.1, -403.0], [722.5, -351.8], [729.2, -332.3], [732.6, -321.4], [733.3, -318.9]];
const KG_SHRINE = [[700.7, -421.9], [694.9, -440.8], [689.4, -457.8], [684.6, -467.8], [672.1, -463.7], [675.6, -453.7], [635.8, -440.5], [628.3, -462.0], [583.9, -441.1], [582.1, -443.4], [578.2, -440.5], [595.7, -389.2]];
const KG_LAWN = [[716.3, -358.8], [707.5, -350.5], [700, -352.5], [688.8, -360], [683.8, -367.5], [683.8, -381.3], [686.3, -387.5], [695, -391.3], [702.5, -392.5], [705, -388.8], [710, -380], [715, -367.5]];
const KG_TREES = [[598.8, -393.8, 5.5], [620.2, -394.2, 5.5], [683.2, -464.8, 5.5], [613.2, -393.2, 5.5], [598.8, -386.8, 5.5], [644.2, -341.2, 5.5], [603.8, -369.8, 5.5], [620.8, -458.8, 5.5], [597.2, -450.8, 5.5], [595.2, -399.2, 5.5], [611.2, -453.8, 5.5], [638.2, -338.8, 5.5], [634.2, -346.2, 5.5], [676.8, -466.8, 5.5], [671.2, -309.8, 5.5], [605.2, -363.2, 5.5], [598.2, -375.8, 5.4], [628.2, -440.8, 5.4], [656.2, -389.8, 5.3], [589.8, -408.8, 5.3], [664.8, -393.2, 4.8], [678.8, -449.8, 4.8], [687.2, -459.8, 4.7], [606.8, -393.8, 4.4], [625.2, -399.8, 4.4], [593.8, -382.2, 4.4], [624.8, -463.8, 4.3], [622.2, -385.2, 4.3], [625.2, -449.8, 4.3], [638.8, -361.8, 4.2], [664.8, -311.2, 4.0], [629.8, -355.8, 4.0], [662.2, -300.8, 4.0], [616.2, -349.2, 3.8], [642.8, -384.8, 3.8], [623.2, -379.8, 3.8], [587.8, -414.8, 3.8], [582.8, -444.2, 3.8], [637.8, -435.8, 3.7], [599.2, -457.2, 3.7], [676.8, -313.2, 3.6], [590.8, -450.2, 3.6], [641.8, -308.2, 3.5], [587.2, -426.8, 3.5], [630.2, -450.8, 3.5], [629.8, -465.2, 3.5], [611.8, -350.8, 3.3], [607.8, -351.8, 3.3], [633.2, -359.2, 3.3], [637.2, -378.8, 3.3], [637.2, -410.8, 3.3], [632.2, -445.8, 3.3], [617.8, -452.2, 3.3], [602.8, -454.8, 3.3], [617.2, -385.8, 3.0], [623.2, -430.8, 3.0], [629.2, -454.8, 3.0], [622.8, -443.8, 2.9], [641.8, -348.8, 2.9], [605.2, -384.8, 2.9], [682.2, -454.2, 2.9], [626.2, -338.2, 2.8], [641.8, -352.2, 2.8], [630.2, -388.8, 2.8], [634.8, -399.2, 2.8], [645.8, -402.2, 2.8], [665.8, -406.8, 2.8], [662.2, -406.8, 2.8], [634.8, -418.2, 2.8], [656.8, -443.2, 2.8], [660.8, -313.8, 2.6], [637.2, -352.2, 2.6], [651.8, -385.2, 2.6], [652.8, -403.8, 2.6], [624.8, -435.2, 2.6], [581.8, -437.8, 2.6], [647.8, -440.2, 2.6], [684.2, -450.8, 2.6], [669.8, -470.2, 2.6], [625.2, -341.8, 2.4], [627.2, -377.8, 2.4], [603.2, -417.8, 2.4], [680.2, -310.2, 2.3], [658.2, -315.8, 2.3], [674.2, -323.2, 2.3], [671.2, -323.2, 2.3], [629.2, -324.2, 2.3], [607.8, -374.8, 2.3], [638.2, -384.2, 2.3], [634.8, -402.8, 2.3], [649.8, -403.8, 2.3], [655.8, -405.8, 2.3], [583.2, -427.2, 2.3], [591.2, -427.8, 2.3], [601.8, -435.2, 2.3], [579.2, -441.2, 2.3], [682.8, -445.8, 2.3], [620.8, -350.2, 2.2], [637.8, -355.2, 2.2], [641.2, -355.8, 2.2], [717.2, -360.8, 2.2], [597.2, -369.2, 2.2], [642.2, -371.2, 2.2], [609.2, -388.2, 2.2], [633.8, -389.2, 2.2], [624.8, -389.8, 2.2], [612.2, -435.8, 2.2], [673.2, -449.2, 2.2]];
function buildKego() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'Kego'; scene.add(grp);
  const pave = new THREE.MeshStandardMaterial({ map: kgTex('kgPave', (g, w, h) => { g.fillStyle = '#c9c3b8'; g.fillRect(0, 0, w, h); const R = rng(5); for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) { const v = 195 + (R() * 24 | 0); g.fillStyle = `rgb(${v},${v - 5},${v - 13})`; g.fillRect(x * 64 + ((y % 2) * 32) % 64 + 1, y * 32 + 1, 62, 30); } g.fillStyle = 'rgba(0,0,0,.05)'; for (let i = 0; i < 300; i++) g.fillRect(R() * w, R() * h, 2, 2); }), color: 0xa29d94, roughness: .85 });
  const gravel = new THREE.MeshStandardMaterial({ map: kgTex('kgGravel', (g, w, h) => { g.fillStyle = '#d6d2c8'; g.fillRect(0, 0, w, h); const R = rng(9); for (let i = 0; i < 2600; i++) { const v = 170 + (R() * 70 | 0); g.fillStyle = `rgb(${v},${v - 3},${v - 9})`; g.fillRect(R() * w, R() * h, 2, 2); } }), color: 0x9b968c, roughness: 1 });
  const sando = new THREE.MeshStandardMaterial({ map: kgTex('kgSando', (g, w, h) => { g.fillStyle = '#a9a398'; g.fillRect(0, 0, w, h); const R = rng(3); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = 160 + (R() * 30 | 0); g.fillStyle = `rgb(${v},${v - 4},${v - 10})`; g.fillRect(x * 64 + 2, y * 64 + 2, 60, 60); } }), color: 0xb0aba2, roughness: .9 });
  const lawnM = new THREE.MeshStandardMaterial({ color: 0x5f8a3e, roughness: 1 });
  const granite = new THREE.MeshStandardMaterial({ color: 0x8e8a82, roughness: .88 }), conc = new THREE.MeshStandardMaterial({ color: 0xbfbab0, roughness: .85 });
  const add = (g, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, G + y, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
  // ---- 공원 바닥: 화강석 판석 + 서쪽 잔디 언덕(서쪽으로 갈수록 높아짐, 위 가장자리에 계단실 지붕 2동)
  kgFlat(grp, KG_PARK, pave, .07, 3.2);
  { const hAt = (x, z) => .12 + 1.7 * THREE.MathUtils.clamp((x - 686) / 28, 0, 1) * (1 - .35 * THREE.MathUtils.clamp((-z - 380) / 12, 0, 1));
    const pos = []; for (let x = 682; x < 718; x += 1) for (let z = -394; z < -349; z += 1) { const cx = x + .5, cz = z + .5; if (!kgInPoly(cx, cz, KG_LAWN)) continue; const p = (a, b) => [a, G + hAt(a, b), b]; pos.push(...p(x, z), ...p(x, z + 1), ...p(x + 1, z + 1), ...p(x, z), ...p(x + 1, z + 1), ...p(x + 1, z)); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, lawnM); m.receiveShadow = true; m.material.side = THREE.DoubleSide; grp.add(m);
    // 언덕 아래 가장자리 화강석 경계석 + 낮은 로프 울타리(사진 Kego Park the NE view from the SW side)
    const E = KG_LAWN; for (let i = 0; i < E.length; i++) { const a = E[i], b = E[(i + 1) % E.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ry = Math.atan2(b[0] - a[0], b[1] - a[1]); const hm = Math.max(hAt(a[0], a[1]), hAt(b[0], b[1]));
      add(new THREE.BoxGeometry(.3, hm + .1, L), granite, (a[0] + b[0]) / 2, (hm + .1) / 2, (a[1] + b[1]) / 2, ry);
      if (hm < .6) for (let s = 0; s < L; s += 2.2) { add(new THREE.CylinderGeometry(.05, .05, .55, 6), new THREE.MeshStandardMaterial({ color: 0x6a5a48 }), a[0] + (b[0] - a[0]) * s / L - .5, .5, a[1] + (b[1] - a[1]) * s / L); } } }
  // 계단실(A·C階段) 지붕: 항공사진의 적갈색 경사 지붕 2동 — 잔디 언덕에 묻힌 유리벽 + 경사 지붕
  { const roofM = new THREE.MeshStandardMaterial({ color: 0x9a5a44, roughness: .7 }), glassM = new THREE.MeshStandardMaterial({ color: 0x2b3438, roughness: .1, metalness: .6, emissive: 0xfff0d0, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(glassM);
    for (const [x, z, w, d, ry] of [[709.5, -355.0, 6.5, 6.0, -.35], [690.8, -389.0, 4.2, 11.5, .33]]) { const st = add(new THREE.BoxGeometry(w - .4, 2.3, d - .4), glassM, x, 1.15, z, ry); const r = add(new THREE.BoxGeometry(w, .25, d), roofM, x, 2.75, z, ry); r.rotation.order = 'YXZ'; r.rotation.z = .28; addCollider(x, z, Math.max(w, d) / 2); } }
  // 공원 안 소형 건물(OSM 외곽 + PLATEAU 높이): 화장실·계단 출입구·급기구·자전거주차장 지붕·交番(安全安心センター)
  for (const [P, h, sk] of [
    [[[636.3, -319.4], [633.3, -318.5], [632.0, -322.6], [635.2, -323.5]], 3.2, 'toilet'],
    [[[652.7, -314.4], [658.6, -316.4], [656.5, -322.2], [649.7, -319.9], [651.0, -316.5], [651.9, -316.8]], 4.0, 'stair'],
    [[[637.7, -381.6], [636.1, -387.6], [630.2, -385.9], [630.6, -384.4], [630.0, -384.0], [630.8, -381.0], [632.0, -381.3], [632.3, -380.1]], 3.8, 'stair'],
    [[[675.6, -393.7], [686.2, -396.8], [684.9, -401.1], [674.3, -398.0]], 4.6, 'stair'],
    [[[704.3, -315.5], [718.5, -319.9], [715.0, -330.3], [711.7, -331.9], [703.0, -329.8], [700.9, -326.8]], 3.4, 'koban']]) {
    const sk2 = sk === 'koban' ? { glass: 0x33414a, wall: 0xe8e6e0, mull: 0x8a9096, spand: .9, head: .5, pitch: 1.8, recess: .12, lit: .9, glow: 0xfff3dc } : sk === 'toilet' ? { glass: 0x3a4248, wall: 0x9e9a92, mull: 0x6b6862, punched: true, ww: .9, wh: .5, sill: 2.1, pitch: 1.6, recess: .1, lit: .2 } : { glass: 0x39444a, wall: 0xaaa59b, mull: 0x5f6266, punched: true, ww: 1.4, wh: 1.5, sill: 1.0, pitch: 3.2, recess: .15, lit: .5, glow: 0xfff0d6, minLen: 2.4 };
    buildFacadeBldg({ name: 'KegoPark_' + sk, vols: [{ poly: P, y0: 0, y1: h, parapet: .25, floors: [{ h }], skin: sk2, seed: P.length * 7 + h * 10 | 0 }] });
    if (sk === 'koban') { const cv = document.createElement('canvas'), g = cv.getContext('2d'); g.font = '700 110px "Hiragino Sans","Noto Sans JP",sans-serif'; cv.width = Math.ceil(g.measureText('交番 KOBAN').width) + 30; cv.height = 150; g.font = '700 110px "Hiragino Sans","Noto Sans JP",sans-serif'; g.fillStyle = '#1d2a4a'; g.textBaseline = 'middle'; g.fillText('交番 KOBAN', 15, 75);
      const m = logo3D(cv, { h: .5, depth: .05, res: 80, dayEI: .2 }); if (m) mountLogo(m, 708.2, G + 2.75, -330.3, -.24, -.97); } }
  // 자전거 주차장 지붕(얇은 캐노피)
  { const r = add(new THREE.BoxGeometry(2.9, .18, 9.0), new THREE.MeshStandardMaterial({ color: 0x5c6166, roughness: .6, metalness: .4 }), 620.0, 2.2, -337.9, .28); for (const s of [-3.8, 0, 3.8]) add(new THREE.CylinderGeometry(.07, .07, 2.2, 8), granite, 620.0 + Math.sin(.28) * s, 1.1, -337.9 + Math.cos(.28) * s); }
  // 놀이터(OSM: springy 2, playhouse) — 고무칩 바닥 + 스프링 놀이기구 + 작은 집
  { kgFlat(grp, [[606, -360], [620, -360], [621, -369], [607, -370]], new THREE.MeshStandardMaterial({ color: 0x6e4f42, roughness: 1 }), .1);
    for (const [x, z, c] of [[611.6, -363.7, 0xe0b23a], [610.0, -366.3, 0x4a8fc4]]) { add(new THREE.CylinderGeometry(.08, .08, .5, 8), new THREE.MeshStandardMaterial({ color: 0x777777, metalness: .6 }), x, .35, z); add(new THREE.SphereGeometry(.35, 12, 8).scale(1.4, .8, .7), new THREE.MeshStandardMaterial({ color: c, roughness: .5 }), x, .85, z); }
    add(new THREE.BoxGeometry(1.8, 1.4, 1.8), new THREE.MeshStandardMaterial({ color: 0xd9c49a, roughness: .7 }), 617.0, .8, -365.0, .3); const rf = add(new THREE.ConeGeometry(1.5, 1.0, 4), new THREE.MeshStandardMaterial({ color: 0xb2483a, roughness: .7 }), 617.0, 2.0, -365.0, .3 + Math.PI / 4); }
  // 가운데 광장: 계절 화단(나무 틀 플랜터, 사진 'the view to the NW from near the center') + 원호형 돌 벤치 + 가로등
  { const wood = new THREE.MeshStandardMaterial({ color: 0x9a6a3e, roughness: .8 }), soil = new THREE.MeshStandardMaterial({ color: 0x4a3a2a }), flowers = [0xd8323a, 0xe85a3a, 0xf0d24a, 0xffffff];
    const R = rng(77); for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, x = 670 + Math.cos(a) * 6.5, z = -350 + Math.sin(a) * 5.5;
      add(new THREE.BoxGeometry(1.6, .55, .8), wood, x, .75, z, a); for (const s of [-.7, .7]) for (const u of [-.32, .32]) add(new THREE.BoxGeometry(.08, .5, .08), wood, x + Math.cos(a) * s + Math.sin(a) * u, .25, z - Math.sin(a) * s + Math.cos(a) * u);
      for (let k = 0; k < 6; k++) add(new THREE.SphereGeometry(.17, 8, 6), new THREE.MeshStandardMaterial({ color: flowers[(R() * 4) | 0], roughness: .8 }), x + Math.cos(a) * (-.6 + k * .24), 1.12, z - Math.sin(a) * (-.6 + k * .24)); }
    // 원호 벤치(항공사진의 동남쪽 동심원 줄): 중심 (677.5,-345) 반지름 29~38m
    for (const [rad, a0, a1] of [[29, .25, 1.6], [32.5, .2, 1.65], [36, .15, 1.7]]) { const n = Math.ceil((a1 - a0) * rad / 2.4); for (let k = 0; k < n; k++) { const a = a0 + (a1 - a0) * (k + .5) / n; const x = 677.5 - Math.cos(a) * rad, z = -345 - Math.sin(a) * rad; if (!kgInPoly(x, z, KG_PARK)) continue; add(new THREE.BoxGeometry(2.0, .45, .55), granite, x, .3, z, Math.atan2(-Math.sin(a), Math.cos(a)) + Math.PI / 2); } }
    const poleM = new THREE.MeshStandardMaterial({ color: 0x55595d, metalness: .6, roughness: .4 }), headM = new THREE.MeshStandardMaterial({ color: 0xf3efe4, emissive: 0xffe2b0, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(headM);
    for (const [x, z] of [[690, -330], [700, -350], [682, -372], [664, -380], [650, -365], [655, -335], [668, -318], [690, -400], [640, -395], [620, -375], [628, -333], [710, -335]]) { add(new THREE.CylinderGeometry(.05, .07, 4.6, 8), poleM, x, 2.3, z); add(new THREE.CylinderGeometry(.16, .1, .35, 10), headM, x, 4.7, z); addCollider(x, z, .2); } }
  // 공원-신사 경계: 돌담 + 쪽문(OSM barrier=wall 370418281, wicket_gate)
  { const W = [[701.5, -423.2], [639.7, -403.8], [592.0, -388.8]]; for (let i = 0; i < W.length - 1; i++) { const a = W[i], b = W[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ry = Math.atan2(b[0] - a[0], b[1] - a[1]);
add(new THREE.BoxGeometry(.5, 1.25, L), granite, (a[0] + b[0]) / 2, .62, (a[1] + b[1]) / 2, ry); add(new THREE.BoxGeometry(.62, .12, L), new THREE.MeshStandardMaterial({ color: 0x8e8a82 }), (a[0] + b[0]) / 2, 1.3, (a[1] + b[1]) / 2, ry); } }

  // ================= 警固神社 =================
  // 참도 축: 배전 정면(621.8,-416.3)에서 서쪽 도로(696,-441) 쪽 — OSM footway 210412542와 일치
  const F = jpFrame([621.8, -416.3], [.944, -.328]);
  kgFlat(grp, KG_SHRINE, gravel, .05, 3);
  { const S = [F.at(-1.5, -2.2), F.at(80, -2.2), F.at(80, 2.2), F.at(-1.5, 2.2)]; kgFlat(grp, S, sando, .09, 2.4); // 서쪽 참도(돌판)
    kgFlat(grp, [[616.3, -459.5], [620.6, -460.8], [626.5, -435.5], [623.0, -434.4]], sando, .09, 2.4); // 남쪽 참도
    kgFlat(grp, [F.at(66, -7), F.at(80, -7), F.at(80, 7), F.at(66, 7)], sando, .085, 2.4); } // 입구 광장
  const stone = new THREE.MeshStandardMaterial({ color: 0x8c887f, roughness: .92 }), lamp = new THREE.MeshStandardMaterial({ color: 0x302820, emissive: 0xffc070, emissiveIntensity: 0, roughness: .8 }); (world.heroNight = world.heroNight || []).push(lamp);
  const red = new THREE.MeshStandardMaterial({ color: 0xb8402e, roughness: .6 }), wood = new THREE.MeshStandardMaterial({ color: 0x7a3f24, roughness: .7 }), woodL = new THREE.MeshStandardMaterial({ color: 0x9a5c35, roughness: .7 }), white = new THREE.MeshStandardMaterial({ color: 0xf1ede4, roughness: .7 }), purple = new THREE.MeshStandardMaterial({ color: 0x55307e, roughness: .9, side: THREE.DoubleSide });
  // 서쪽 입구: 대형 석등 한 쌍 + 돌 볼라드 + 화강석 明神鳥居 (사진 'the main entrance', 'the torii and Kego Sandō')
  for (const t of [-5.6, 5.6]) jpLantern(grp, ...F.at(73.5, t), 5.6, F.ry, stone, lamp, true);
  for (let t = -6; t <= 6; t += 2) if (Math.abs(t) > 2.5) { const p = F.at(78.5, t); add(new THREE.CylinderGeometry(.24, .26, .6, 12), stone, p[0], .3, p[1]); add(new THREE.SphereGeometry(.24, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), stone, p[0], .6, p[1]); }
  jpTorii(grp, F.at(64.5, 0), F.f, 4.9, 7.2, granite);
  for (const s of [61, 52, 43]) for (const t of [-3.0, 3.0]) jpNobori(grp, ...F.at(s, t), F.ry + Math.PI / 2 * Math.sign(t), 6.2, '警固神社');
  for (const s of [34, 18]) for (const t of [-3.2, 3.2]) jpLantern(grp, ...F.at(s, t), 2.6, F.ry, stone, lamp, false);
  // 狛犬 한 쌍
  for (const t of [-3.4, 3.4]) { const p = F.at(10.5, t); add(new THREE.BoxGeometry(1.0, 1.3, 1.4), stone, p[0], .65, p[1], F.ry); const b = add(new THREE.SphereGeometry(.42, 10, 8).scale(1, 1.15, 1.25), stone, p[0], 1.75, p[1]); add(new THREE.SphereGeometry(.3, 10, 8), stone, p[0] + F.f[0] * .35, 2.25, p[1] + F.f[1] * .35); }
  // 남쪽 입구 鳥居 (OSM way 1249157849, 경간 5.0m)
  jpTorii(grp, [618.7, -454.5], [.399, .917], 4.6, 5.8, granite);
  // 手水舎: 맞배지붕 + 4기둥 + 돌 물확 (OSM building=roof 1271463877, 4.4×2.6m)
  { const Ft = jpFrame([644.1, -427.8], F.f); for (const s of [-1.9, 1.9]) for (const t of [-1.1, 1.1]) jpBox(grp, Ft, .22, 2.6, .22, wood, s, t, 1.3); jpBox(grp, Ft, 1.0, .6, 2.4, stone, 0, 0, .3);
    jpRoof(grp, Ft, { ridge: 'f', hl: 2.8, hw: 1.9, y0: 2.55, yr: 3.75, type: 'kiri', mats: jpRoofMats('copperGrey'), th: .2, oni: false, ridgeW: .25, ridgeH: .25 }); addCollider(644.1, -427.8, 2.2); }
  // 神門(평입 팔작, 붉은 기둥 8개) + 透塀(붉은 살창 + 회색 기와 갓) — 사진 'the outside of the shinmon'
  { const sG = 6.0; for (const s of [sG - 1.6, sG + 1.6]) for (const t of [-4.1, -1.65, 1.65, 4.1]) { jpCyl(grp, F, .2, .21, 3.7, red, s, t, 1.85, 12); jpBox(grp, F, .5, .3, .5, stone, s, t, .15); }
    for (const s of [sG - 1.6, sG + 1.6]) { jpBox(grp, F, 9.0, .32, .26, red, s, 0, 3.55); jpBox(grp, F, 9.0, .22, .2, red, s, 0, 2.7); }
    for (const t of [-4.1, -1.65, 1.65, 4.1]) jpBox(grp, F, .22, .3, 3.6, red, sG, t, 3.55);
    for (const sg of [-1, 1]) { jpBox(grp, F, 2.3, 2.6, .12, wood, sG, sg * 2.9, 1.35); jpBox(grp, F, 2.3, .55, .14, white, sG, sg * 2.9, 3.05); } // 옆 칸 판벽 + 흰 회벽 띠
    jpBox(grp, F, 9.4, .35, 4.2, stone, sG, 0, .17); // 기단
    jpRoof(grp, F, { s0: sG, ridge: 't', hl: 6.0, hw: 3.6, y0: 3.85, yr: 6.4, type: 'iri', irL: .6, irW: .45, y1: 4.9, mats: jpRoofMats('copperGrey'), th: .3, gable: wood });
    for (const sg of [-1, 1]) addCollider(...F.at(sG, sg * 3.2), 1.4);
    // 透塀: 神門 양옆에서 경내를 둘러쌈 (OSM 210412527 북·서변, 210412530 남변)
    const gn = F.at(sG, 4.7), gs = F.at(sG, -4.7);
    const lines = [[[595.4, -395.0], [618.1, -400.5], [618.8, -398.3], [631.4, -402.6], gn], [gs, [622.8, -431.2], [620.6, -430.4], [589.9, -418.3], [595.4, -395.0]]];
    const latM = new THREE.MeshStandardMaterial({ color: 0xb8402e, roughness: .6, transparent: true, alphaTest: .4, side: THREE.DoubleSide, map: kgTex('kgLattice', (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#ffffff'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 9, h); g.fillRect(0, 0, w, 14); g.fillRect(0, h - 14, w, 14); }, 128, 128) });
    const capM = jpRoofMats('tile').top;
    for (const L of lines) for (let i = 0; i < L.length - 1; i++) { const a = L[i], b = L[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < .2) continue; const ry = Math.atan2(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      add(new THREE.BoxGeometry(.3, .55, len), white, mx, .27, mz, ry); // 흰 하부 벽
      const pg = new THREE.PlaneGeometry(len, 1.3); { const uv = pg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len / 1.1); } add(pg, latM, mx, 1.2, mz, ry + Math.PI / 2); // 붉은 살창
      add(new THREE.BoxGeometry(.18, .18, len), red, mx, 1.9, mz, ry); add(new THREE.BoxGeometry(.18, .18, len), red, mx, .58, mz, ry);
      for (let s = 0; s <= len; s += 1.8) add(new THREE.BoxGeometry(.18, 1.9, .18), red, a[0] + (b[0] - a[0]) * s / len, .95, a[1] + (b[1] - a[1]) * s / len, ry);
      const cp = add(new THREE.BoxGeometry(.95, .12, len + .3), capM, mx, 2.1, mz, ry); add(new THREE.BoxGeometry(.25, .22, len + .3), jpRoofMats('tile').ridge, mx, 2.22, mz, ry);
      for (let s = .5; s < len; s += 3) addCollider(a[0] + (b[0] - a[0]) * s / len, a[1] + (b[1] - a[1]) * s / len, .4); } }
  // 拝殿(妻入り 팔작, 회색 기와) + 向拝(앞 처마) + 本殿(맞배, 녹청 동판, 千木·鰹木) — 사진 'the honden and haiden', 'the façade of the haiden', 'the SE side of the honden'
  { const T0 = -1.2; // 건물 중심선이 참도 축보다 약간 남쪽(OSM 외곽)
    // 배전: s -12 ~ -1.5, 폭 10m, 바닥 0.9m
    jpBox(grp, F, 10.6, .9, 11.2, stone, -6.8, T0, .45);
    const wallTop = 4.6; for (const s of [-12, -8.5, -5, -1.5]) for (const t of [-4.8, -1.6, 1.6, 4.8]) jpBox(grp, F, .32, wallTop - .9, .32, wood, s, T0 + t, .9 + (wallTop - .9) / 2);
    for (const sg of [-1, 1]) { jpBox(grp, F, .14, 2.9, 10.4, woodL, -6.75, T0 + sg * 4.8, 2.4); jpBox(grp, F, .18, .35, 10.6, wood, -6.75, T0 + sg * 4.82, 1.05); for (let s = -11.5; s < -1.5; s += 1.0) jpBox(grp, F, .05, 1.6, .05, wood, s, T0 + sg * 4.9, 2.2); } // 옆벽 판벽 + 살창
    jpBox(grp, F, 9.6, 2.9, .14, woodL, -12.0, T0, 2.4);
    { // 정면: 가운데 격자문 + 양옆 보라색 막(흰 원 문양)
      jpBox(grp, F, 3.0, 2.8, .1, new THREE.MeshStandardMaterial({ color: 0x6b3a20, emissive: 0xffb060, emissiveIntensity: 0, roughness: .7 }), -1.6, T0, 2.35);
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256; const g = cv.getContext('2d'); g.fillStyle = '#55307e'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#fff'; g.lineWidth = 12; g.strokeRect(78, 78, 100, 100); g.fillStyle = '#fff'; g.beginPath(); g.arc(128, 128, 28, 0, 7); g.fill(); const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
      for (const sg of [-1, 1]) { const p = F.at(-1.55, T0 + sg * 3.15); const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2.9), new THREE.MeshStandardMaterial({ map: tx, roughness: .95, side: THREE.DoubleSide })); pl.position.set(p[0], G + 2.35, p[1]); pl.rotation.y = F.ry; grp.add(pl); }
      jpBox(grp, F, 9.8, .3, .3, wood, -1.5, T0, wallTop - .2); jpBox(grp, F, 9.8, .25, .25, wood, -1.5, T0, 3.85); }
    jpRoof(grp, F, { s0: -6.8, t0: T0, ridge: 'f', hl: 7.6, hw: 6.9, y0: 4.55, yr: 8.1, type: 'iri', irL: .78, irW: .5, y1: 5.6, mats: jpRoofMats('tile'), th: .35, gable: woodL });
    // 向拝: 기둥 2 + 작은 맞배 처마(妻 정면으로 唐破風 대신 단순 곡선) + 계단 + 새전함
    for (const t of [-2.4, 2.4]) { jpBox(grp, F, .28, 3.1, .28, wood, 1.6, T0 + t, 1.55); jpBox(grp, F, .45, .25, .45, stone, 1.6, T0 + t, .12); }
    jpBox(grp, F, 5.4, .28, .28, wood, 1.6, T0, 3.1); jpBox(grp, F, .25, .28, 3.4, wood, 0, T0 - 2.4, 3.1); jpBox(grp, F, .25, .28, 3.4, wood, 0, T0 + 2.4, 3.1);
    jpRoof(grp, F, { s0: .3, t0: T0, ridge: 't', hl: 3.4, hw: 2.0, y0: 3.3, yr: 4.6, type: 'kiri', mats: jpRoofMats('tile'), th: .25, oni: false, ridgeW: .3, ridgeH: .3 });
    for (const [s, y] of [[1.5, .15], [.9, .45], [.3, .75]]) jpBox(grp, F, 4.2, .3, .6, stone, s, T0, y); // 돌계단
    jpBox(grp, F, 1.6, .7, .8, wood, .3, T0, .35); // 賽銭箱
    // 본전: s -23 ~ -13, 폭 8.6, 높은 마루(1.4m) + 둘레 툇마루 난간, 맞배 동판 지붕(정면 박공) + 千木 + 鰹木
    jpBox(grp, F, 9.6, 1.0, 11.0, stone, -18.2, T0, .5);
    for (const s of [-22, -18.2, -14.4]) for (const t of [-3.6, 0, 3.6]) jpBox(grp, F, .3, 1.4, .3, wood, s, T0 + t, 1.0 + .7);
    jpBox(grp, F, 9.2, .2, 10.6, wood, -18.2, T0, 2.45); // 툇마루
    jpBox(grp, F, 6.8, 3.0, 7.6, woodL, -18.2, T0, 4.05); jpBox(grp, F, 7.0, .3, 7.8, wood, -18.2, T0, 5.5);
    for (const sg of [-1, 1]) { jpBox(grp, F, .08, .08, 10.4, wood, -18.2, T0 + sg * 4.5, 3.25); jpBox(grp, F, 9.0, .08, .08, wood, -18.2 + sg * 5.2, T0, 3.25); }
    jpBox(grp, F, 1.6, 2.2, .1, new THREE.MeshStandardMaterial({ color: 0x5a2e18, roughness: .6 }), -14.35, T0, 3.7); // 정면 문(마름모 문양 문짝 자리)
    const hR = jpRoof(grp, F, { s0: -18.2, t0: T0, ridge: 'f', hl: 7.0, hw: 6.0, y0: 5.0, yr: 8.6, type: 'kiri', exp: 1.9, mats: jpRoofMats('copper'), th: .3, gableIn: 1.2, wallTop: 5.6, wallHW: 3.9, gable: woodL, oni: false, ridgeW: .5, ridgeH: .45 });
    // 千木: 양 끝 박공 위로 X자 판 / 鰹木: 용마루 위 가로 통나무 3개
    const cm = jpRoofMats('copper').ridge;
    for (const e of [-1, 1]) for (const sg of [-1, 1]) { const p = F.at(-18.2 + e * 6.6, T0); const b = new THREE.Mesh(new THREE.BoxGeometry(.12, 2.2, .3), cm); b.position.set(p[0], G + 9.2, p[1]); b.rotation.order = 'YXZ'; b.rotation.y = F.ry + Math.PI / 2; b.rotation.x = sg * .5; grp.add(b); }
    for (const s of [-2.4, 0, 2.4]) { const p = F.at(-18.2 + s, T0); const b = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, 1.3, 10), cm); b.position.set(p[0], G + 9.05, p[1]); b.rotation.order = 'YXZ'; b.rotation.y = F.ry; b.rotation.z = Math.PI / 2; grp.add(b); }
    // 배전-본전 사이 幣殿(낮은 연결 지붕)
    jpBox(grp, F, 4.2, 3.2, 2.2, woodL, -12.6, T0, 2.6); jpRoof(grp, F, { s0: -12.6, t0: T0, ridge: 'f', hl: 1.6, hw: 2.8, y0: 4.2, yr: 5.6, type: 'kiri', mats: jpRoofMats('tile'), th: .2, oni: false, ridgeW: .3, ridgeH: .3 });
    for (const [s, t, r] of [[-6.8, 0, 5.5], [-18.2, 0, 5.0], [-12.6, 0, 2]]) addCollider(...F.at(s, T0 + t), r); }
  // 今益稲荷神社(경내 동남쪽): 작은 맞배 사당 + 붉은 鳥居 2기 (OSM 1271602337)
  { const Fi = jpFrame([591.6, -437.0], [.97, .24]); jpBox(grp, Fi, 3.6, .6, 4.4, stone, 0, 0, .3); jpBox(grp, Fi, 3.0, 2.0, 3.6, woodL, 0, 0, 1.6);
    jpRoof(grp, Fi, { ridge: 'f', hl: 2.6, hw: 2.2, y0: 2.6, yr: 3.9, type: 'kiri', mats: jpRoofMats('copper'), th: .2, oni: false, ridgeW: .25, ridgeH: .25 });
    for (const s of [3.2, 5.0]) jpTorii(grp, Fi.at(s, 0), Fi.f, 1.7, 2.6, red, { kasagiMat: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: .6, side: THREE.DoubleSide }) }); addCollider(591.6, -437.0, 2.2); }
  // 神徳殿(OSM 210412526): 콘크리트 + 큰 유리창(실내 조명), 깊은 처마의 낮은 모임지붕 — 사진 'the shintoku-den'
  { const P = [[647.3, -406.0], [643.5, -418.1], [651.1, -420.5], [650.5, -422.2], [656.6, -424.1], [657.2, -422.1], [669.8, -426.1], [670.6, -423.6], [674.8, -424.9], [673.5, -428.8], [683.8, -432.0], [684.5, -429.8], [694.7, -433.0], [698.4, -421.4], [672.7, -413.3], [672.4, -413.9]];
    buildFacadeBldg({ name: 'Shintokuden', vols: [{ poly: P, y0: 0, y1: 4.6, parapet: .3, floors: [{ h: 4.6 }], skin: { glass: 0x6e5a42, wall: 0xc9c4b9, mull: 0x4e4a44, spand: .7, head: .9, pitch: 3.2, recess: .35, lit: .85, glow: 0xffcf8a, minLen: 2.5 }, seed: 52 }] });
    const Fh = jpFrame(F.at(34.2, 11.7), F.f); // 본관(동쪽 절반): 지붕 용마루 11.6m(PLATEAU)
    buildFacadeBldg({ name: 'Shintokuden2', vols: [{ poly: [Fh.at(-12.6, -5.6), Fh.at(12.6, -5.6), Fh.at(12.6, 5.6), Fh.at(-12.6, 5.6)].reverse(), y0: 4.6, y1: 8.2, parapet: 0, floors: [{ h: 3.6 }], skin: { glass: 0x6e5a42, wall: 0xc9c4b9, mull: 0x4e4a44, spand: .4, head: .6, pitch: 3.0, recess: .3, lit: .7, glow: 0xffcf8a }, seed: 53 }] });
    jpRoof(grp, Fh, { ridge: 'f', hl: 14.4, hw: 7.4, y0: 8.1, yr: 10.1, type: 'iri', irL: .9, irW: .2, y1: 9.6, exp: 1.1, mats: jpRoofMats('tile'), th: .3, oni: false, ridgeW: .35, ridgeH: .3, gable: new THREE.MeshStandardMaterial({ color: 0xc9c4b9 }) }); }
  // 社務所ビル(2023 준공, 地上9F): 1·2층 짙은 유리 기단 + 3~9층 층마다 비스듬한 목재 처마(경사 소핏)와 화분대가 엇갈리며 돌출 — 사진 'Kego-jinja Shamusho Bldg …'
  { const P = [[674.7, -453.9], [636.2, -441.3], [629.1, -462.1], [651.9, -472.2], [658.3, -459.0], [671.5, -463.6]]; // 일직선 위 꼭짓점(640.7,-442.8) 제거
    buildFacadeBldg({ name: 'KegoShamusho', vols: [{ poly: kgOffsetPoly(P, -.6), y0: 0, y1: 9.2, parapet: 0, floors: [{ h: 5.0, kind: 'shop' }, { h: 4.2 }], skin: { glass: 0x2a2e31, wall: 0x1e2022, mull: 0x111214, spand: .3, head: .4, pitch: 2.4, recess: .3, lit: .7, glow: 0xffd9a0 }, seed: 61 }] });
    const R = rng(23), fasc = new THREE.MeshStandardMaterial({ color: 0x232527, roughness: .6, metalness: .3, side: THREE.DoubleSide }), sof = new THREE.MeshStandardMaterial({ color: 0x6a4a32, roughness: .75, side: THREE.DoubleSide }), plant = new THREE.MeshStandardMaterial({ color: 0x5b7a3a, roughness: 1 });
    const Pin = kgOffsetPoly(P, -1.4); let y = 9.2;
    for (let k = 0; k < 7; k++) { const h = 3.9;
      buildFacadeBldg({ name: 'KegoShamusho' + k, vols: [{ poly: Pin, y0: y, y1: y + h - .9, parapet: 0, floors: [{ h: h - .9 }], skin: { glass: 0x9fb3ba, wall: 0x2a2c2e, mull: 0x3a3d40, spand: .25, head: .1, pitch: 1.8, recess: .08, lit: .45, glow: 0xfff0d8 }, seed: 70 + k }] });
      const Po = kgOffsetPoly(P, P.map(() => .25 + R() * .9)); const yt = y + h, yb = yt - 1.0; // 바깥 윤곽(층마다 다르게 돌출) ← 안쪽 유리선
      const pos = [], top = []; for (let i = 0; i < P.length; i++) { const j = (i + 1) % P.length, a = Po[i], b = Po[j], c = Pin[j], d = Pin[i];
        pos.push(a[0], G + yt - .3, a[1], b[0], G + yt - .3, b[1], c[0], G + yb, c[1], a[0], G + yt - .3, a[1], c[0], G + yb, c[1], d[0], G + yb, d[1]); // 경사 소핏
        top.push(a[0], G + yt, a[1], b[0], G + yt, b[1], c[0], G + yt, c[1], a[0], G + yt, a[1], c[0], G + yt, c[1], d[0], G + yt, d[1]);
        top.push(a[0], G + yt - .3, a[1], b[0], G + yt - .3, b[1], b[0], G + yt, b[1], a[0], G + yt - .3, a[1], b[0], G + yt, b[1], a[0], G + yt, a[1]); }
      const mk = (arr, m) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; grp.add(o); }; mk(pos, sof); mk(top, fasc);
      if (k < 6) for (let i = 0; i < P.length; i++) { const a = Po[i], b = Po[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 4 || R() < .35) continue; const s0 = L * (.15 + R() * .3), s1 = s0 + L * (.2 + R() * .25); const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, sl = Math.min(L, s1) - s0; add(new THREE.BoxGeometry(.45, .5, sl), plant, a[0] + ux * (s0 + sl / 2), yt + .25, a[1] + uz * (s0 + sl / 2), Math.atan2(ux, uz)).position.addScaledVector(new THREE.Vector3(-uz * fkPolyOrient(P), 0, ux * fkPolyOrient(P)), -.5); }
      y += h; }
    { const sh = new THREE.Shape(Pin.map(([x, z]) => new THREE.Vector2(x, -z))); const rg = new THREE.ShapeGeometry(sh); rg.rotateX(-Math.PI / 2); const r = new THREE.Mesh(rg, fasc); r.position.y = G + y + .02; grp.add(r); } }
}
function CUSTOM_GROUND() { return [KG_PARK, SM_PW, TC_W, TC_E, [[1120.4, -247.3], [1040.3, -224.6], [1034.5, -243.9], [1046.5, -247.5], [1042.2, -264.1], [1110.1, -283.4]]]; }
function CUSTOM_TREES() { const inner = [[589.9, -418.3], [595.4, -395.0], [631.4, -402.6], [622.8, -431.2]]; return KG_TREES.filter(([x, z]) => (kgInPoly(x, z, KG_PARK) || kgInPoly(x, z, KG_SHRINE)) && !kgInPoly(x, z, inner)).concat(SM_TREE_LIST().filter(([x, z]) => kgInPoly(x, z, SM_PW))).concat(TC_TREES, DGC_TREE_LIST()); }
// ------------------------------------------------------------ 住吉神社 (筑前國一之宮, 博多区住吉3) — 本殿 1623년 재건(住吉造, 국가 중요문화재)
//  배치: OSM 경내 45779271 · 拝殿 312866947 · 本殿 1162734519 · 幣殿 1162734518 · 本殿 透塀 1162734517 · 神門 826460746 · 手水舎 826460743 · 祈願受付 1162734515 · 참도 724490190/826460738/826460737 · 鳥居 '住吉宮' 노드
//  숲: 국토지리원 항공사진(z18) 식생 마스크에서 수관 중심·반경 258그루
//  형태(Commons): 'Haiden of Sumiyoshi Shrine' (5칸 붉은 배전, 회흑색 팔작 지붕, 녹색 지붕 석등), 'Sumiyoshi-jinja (Fukuoka) honden' (붉은 透塀: 흰 하부판 + 녹색 살창, 본전 노송나무껍질 지붕 + 千木·鰹木),
//   'Shinmon Gate … Nov 23 2018' (붉은 3칸 신문 + 좌우 회랑, 회흑 지붕), 'Torii of Sumiyoshi Shrine in Fukuoka City' (오래된 肥前式 돌 도리이)
const SM_PW = [[-515.3, -631.6], [-516.4, -651.1], [-548.1, -646.9], [-589.1, -642.9], [-589.9, -650.5], [-608.1, -648.7], [-611.5, -675.3], [-637.1, -670.9], [-640.2, -687.2], [-674.1, -681.9], [-692.2, -720.8], [-787.7, -656.7], [-757.0, -619.0], [-782.2, -598.7], [-747.9, -556.2], [-724.6, -574.5], [-695.6, -575.2], [-675.5, -558.2], [-651.3, -568.9], [-646.4, -562.8], [-627.7, -580.0], [-626.3, -582.8], [-628.8, -596.2], [-627.1, -598.9], [-592.7, -608.8]];
const SM_TREES = [[-665.5,-651.2,6.0],[-698.9,-656.2,6.0],[-672.5,-653.7,6.0],[-713.8,-627.4,6.0],[-660.0,-656.2,6.0],[-691.9,-654.2,6.0],[-731.3,-634.8,6.0],[-730.3,-590.7,6.0],[-713.8,-619.0,6.0],[-705.4,-652.7,6.0],[-669.5,-645.3,6.0],[-658.6,-648.7,6.0],[-712.3,-648.2,6.0],[-680.0,-655.2,6.0],[-650.6,-664.1,6.0],[-696.9,-663.1,6.0],[-695.9,-648.2,6.0],[-637.6,-651.2,6.0],[-732.3,-598.2,6.0],[-704.4,-661.6,6.0],[-650.1,-675.0,6.0],[-698.9,-584.3,6.0],[-733.8,-660.6,6.0],[-704.9,-613.0,6.0],[-735.2,-640.8,6.0],[-621.2,-645.3,6.0],[-667.0,-658.6,6.0],[-643.6,-660.6,6.0],[-610.7,-612.5,6.0],[-736.7,-667.6,6.0],[-643.6,-645.8,6.0],[-674.5,-590.2,6.0],[-706.9,-630.4,6.0],[-750.7,-588.3,6.0],[-651.1,-645.3,6.0],[-720.8,-630.4,6.0],[-775.1,-655.2,6.0],[-606.3,-640.8,6.0],[-716.8,-692.8,6.0],[-628.7,-646.7,6.0],[-734.7,-605.1,6.0],[-663.0,-583.3,6.0],[-596.8,-641.8,6.0],[-734.7,-628.4,6.0],[-724.8,-689.4,6.0],[-720.8,-616.0,6.0],[-712.8,-634.8,6.0],[-662.5,-642.8,6.0],[-724.8,-599.2,6.0],[-719.3,-651.7,6.0],[-694.4,-640.8,6.0],[-670.5,-584.3,6.0],[-615.7,-650.2,6.0],[-692.9,-669.0,6.0],[-741.7,-644.3,6.0],[-736.7,-586.8,6.0],[-674.5,-639.8,6.0],[-616.7,-608.6,6.0],[-725.8,-639.8,6.0],[-697.9,-611.1,6.0],[-676.5,-647.7,6.0],[-685.9,-659.1,6.0],[-674.5,-660.6,6.0],[-713.8,-611.5,6.0],[-586.8,-619.0,6.0],[-744.2,-668.6,6.0],[-770.1,-660.6,6.0],[-658.1,-663.1,6.0],[-705.9,-587.3,6.0],[-709.8,-667.1,6.0],[-747.7,-565.9,6.0],[-727.8,-583.8,6.0],[-735.7,-653.7,6.0],[-692.9,-580.3,6.0],[-717.8,-601.1,6.0],[-652.6,-657.2,6.0],[-594.3,-618.5,6.0],[-756.2,-583.3,6.0],[-672.5,-597.2,6.0],[-626.7,-607.6,6.0],[-644.6,-680.0,6.0],[-685.9,-650.2,6.0],[-713.3,-588.3,6.0],[-722.8,-589.2,6.0],[-604.3,-616.0,6.0],[-718.3,-644.3,6.0],[-726.8,-658.6,6.0],[-707.9,-622.9,6.0],[-655.6,-582.8,6.0],[-559.9,-623.4,6.0],[-738.7,-634.4,6.0],[-687.4,-575.4,6.0],[-743.7,-584.8,6.0],[-740.2,-623.4,6.0],[-714.3,-699.8,6.0],[-749.2,-636.3,6.0],[-702.9,-645.8,6.0],[-630.7,-653.7,6.0],[-729.8,-669.5,6.0],[-774.1,-647.7,5.9],[-754.2,-594.7,5.9],[-636.6,-658.6,5.9],[-743.2,-676.5,5.9],[-680.0,-682.9,5.9],[-613.2,-643.3,5.7],[-738.2,-611.5,5.6],[-571.4,-622.9,5.6],[-700.9,-635.3,5.6],[-712.3,-655.7,5.6],[-616.7,-657.6,5.6],[-751.7,-667.6,5.6],[-704.4,-579.3,5.5],[-655.1,-680.5,5.5],[-746.7,-594.2,5.5],[-727.3,-612.5,5.5],[-699.4,-618.5,5.5],[-709.3,-641.3,5.3],[-611.7,-635.8,5.2],[-680.5,-586.3,5.1],[-732.3,-688.9,5.1],[-763.1,-581.3,5.0],[-618.2,-636.8,5.0],[-738.2,-594.2,5.0],[-626.2,-639.8,5.0],[-655.6,-670.0,5.0],[-686.4,-672.5,5.0],[-767.1,-586.3,4.9],[-665.0,-665.6,4.9],[-644.6,-668.1,4.9],[-700.9,-669.0,4.9],[-589.8,-639.3,4.8],[-667.5,-637.3,4.6],[-573.4,-640.8,4.6],[-706.4,-605.6,4.6],[-682.0,-665.1,4.6],[-762.1,-666.6,4.6],[-700.9,-626.4,4.5],[-745.7,-629.4,4.5],[-680.5,-635.8,4.5],[-782.6,-655.7,4.5],[-617.7,-664.6,4.5],[-714.8,-672.5,4.5],[-714.8,-685.9,4.5],[-738.2,-574.4,4.5],[-616.2,-617.5,4.5],[-755.2,-640.8,4.5],[-644.6,-653.2,4.5],[-722.3,-671.0,4.5],[-752.2,-577.3,4.4],[-579.9,-617.0,4.4],[-692.4,-676.5,4.4],[-692.4,-587.8,4.2],[-740.2,-600.1,4.2],[-604.8,-608.6,4.2],[-755.2,-616.5,4.2],[-727.3,-626.9,4.2],[-701.4,-710.7,4.2],[-681.0,-593.7,4.0],[-689.4,-595.7,4.0],[-679.0,-601.1,4.0],[-659.5,-576.8,4.0],[-723.8,-577.3,4.0],[-567.9,-641.8,4.0],[-635.6,-644.3,4.0],[-687.9,-637.3,3.9],[-705.4,-707.7,3.9],[-699.9,-591.7,3.7],[-602.3,-646.7,3.7],[-722.8,-623.4,3.5],[-691.4,-633.9,3.5],[-659.5,-589.7,3.5],[-665.0,-600.1,3.5],[-660.5,-604.6,3.5],[-600.8,-635.8,3.5],[-647.1,-639.3,3.5],[-639.1,-639.8,3.5],[-753.7,-651.7,3.5],[-749.7,-679.5,3.5],[-687.4,-681.9,3.5],[-681.5,-689.9,3.5],[-756.2,-633.9,3.2],[-761.1,-640.3,3.2],[-730.3,-646.2,3.2],[-763.1,-649.2,3.2],[-638.6,-667.6,3.2],[-712.8,-580.8,3.1],[-764.6,-631.4,3.1],[-697.9,-714.7,3.1],[-662.5,-565.9,3.1],[-751.7,-571.9,3.1],[-671.0,-576.8,3.1],[-718.8,-576.8,3.1],[-761.1,-596.7,3.1],[-690.9,-609.1,3.1],[-751.7,-628.4,3.1],[-662.0,-635.3,3.1],[-717.3,-667.6,3.1],[-675.0,-674.5,3.1],[-743.2,-683.9,3.1],[-565.9,-618.5,3.0],[-610.2,-620.0,3.0],[-632.2,-639.8,3.0],[-578.9,-641.8,3.0],[-559.9,-643.8,3.0],[-725.3,-647.2,3.0],[-623.2,-652.2,3.0],[-741.2,-658.6,3.0],[-710.3,-689.4,3.0],[-670.0,-562.5,2.8],[-674.5,-578.3,2.8],[-776.1,-594.7,2.8],[-621.7,-602.1,2.8],[-599.8,-608.6,2.8],[-653.1,-638.3,2.8],[-584.4,-641.8,2.8],[-592.8,-647.7,2.8],[-617.7,-670.0,2.8],[-694.9,-717.1,2.8],[-675.0,-560.0,2.6],[-733.8,-579.8,2.6],[-768.6,-599.7,2.6],[-707.9,-600.1,2.6],[-758.7,-601.6,2.6],[-699.9,-604.1,2.6],[-768.1,-652.7,2.6],[-752.2,-655.7,2.6],[-703.4,-679.5,2.6],[-728.8,-683.4,2.6],[-722.8,-696.8,2.6],[-672.0,-565.9,2.5],[-755.2,-567.4,2.5],[-743.7,-575.9,2.5],[-641.1,-576.4,2.5],[-696.4,-603.6,2.5],[-610.2,-605.1,2.5],[-587.8,-611.5,2.5],[-750.2,-613.0,2.5],[-732.8,-621.5,2.5],[-752.7,-624.4,2.5],[-581.9,-624.9,2.5],[-675.0,-631.9,2.5],[-605.3,-633.4,2.5],[-657.6,-637.3,2.5],[-754.7,-646.2,2.5],[-736.2,-675.0,2.5],[-703.9,-687.4,2.5],[-740.7,-563.5,2.4],[-684.4,-567.4,2.4],[-757.7,-570.4,2.4],[-695.4,-591.7,2.4],[-758.2,-625.9,2.4],[-762.6,-644.8,2.4],[-779.1,-661.1,2.4],[-768.6,-668.1,2.4],[-641.1,-673.5,2.4],[-659.1,-675.0,2.4],[-664.5,-681.4,2.4],[-685.9,-686.9,2.4]];
function buildSumiyoshi() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'Sumiyoshi'; scene.add(grp);
  const add = (g, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, G + y, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
  const sand = new THREE.MeshStandardMaterial({ map: kgTex('smSand', (g, w, h) => { g.fillStyle = '#c4b89c'; g.fillRect(0, 0, w, h); const R = rng(11); for (let i = 0; i < 3000; i++) { const v = 150 + (R() * 60 | 0); g.fillStyle = `rgb(${v},${v - 8},${v - 26})`; g.fillRect(R() * w, R() * h, 2, 2); } }), color: 0x9d9482, roughness: 1 });
  const sando = new THREE.MeshStandardMaterial({ map: kgTex('kgSando'), color: 0xa8a39a, roughness: .9 });
  kgFlat(grp, SM_PW, sand, .05, 3);
  // 축: 배전 정면 중심(-660.5,-620.3)에서 서쪽(신문·一の鳥居) 방향
  const F = jpFrame([-660.5, -620.3], [.990, -.141]);
  { const W = [F.at(-.5, -2), F.at(36, -2), F.at(36, 2), F.at(-.5, 2)]; kgFlat(grp, W, sando, .09, 2.4); // 신문~배전 돌 참도
    const p0 = [-505.4, -642.1], p1 = [-520.5, -640.1], p2 = [-604.8, -628.4], p3 = [-623.1, -625.8]; // 서쪽 참도(OSM 724490190)
    for (const [a, b] of [[p0, p1], [p1, p2], [p2, p3]]) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / L * 2.6, nz = (b[0] - a[0]) / L * 2.6; kgFlat(grp, [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]], sando, .085, 2.4); } }
  const red = new THREE.MeshStandardMaterial({ color: 0xc9442c, roughness: .6 }), white = new THREE.MeshStandardMaterial({ color: 0xf0ece2, roughness: .7 }), green = new THREE.MeshStandardMaterial({ color: 0x2f7a5a, roughness: .5 }), stone = new THREE.MeshStandardMaterial({ color: 0x8c887f, roughness: .92 }), oldStone = new THREE.MeshStandardMaterial({ color: 0x77736a, roughness: .95 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0x3a2e22, emissive: 0xffc070, emissiveIntensity: 0, roughness: .8 }); (world.heroNight = world.heroNight || []).push(lamp);
  const roofDark = jpRoofMats('tile'), hiwada = (() => { const k = 'm_hiwada'; if (JP_TEX[k]) return JP_TEX[k]; const top = new THREE.MeshStandardMaterial({ map: jpStripeTex('hiwada', '#5a5248', '#4a433b'), roughness: .95, side: THREE.DoubleSide }); return (JP_TEX[k] = { top, soffit: new THREE.MeshStandardMaterial({ color: 0x8a5232, roughness: .8, side: THREE.DoubleSide }), ridge: new THREE.MeshStandardMaterial({ color: 0x3e3832, roughness: .8 }) }); })();
  // 붉은 透塀/회랑 벽 한 구간: 흰 하부판 + 녹색 세로 살창 + 붉은 틀 + 회흑 지붕 갓 (사진 'honden' 2장)
  const latG = new THREE.MeshStandardMaterial({ color: 0x2f6e52, roughness: .6, transparent: true, alphaTest: .4, side: THREE.DoubleSide, map: kgTex('smLat', (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; for (let x = 6; x < w; x += 22) g.fillRect(x, 0, 8, h); }, 128, 64) });
  const wallRun = (a, b, h = 3.2, roof = true) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .3) return; const ry = Math.atan2(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    add(new THREE.BoxGeometry(.35, .3, L + .2), stone, mx, .15, mz, ry); add(new THREE.BoxGeometry(.18, 1.0, L), white, mx, .8, mz, ry);
    const pg = new THREE.PlaneGeometry(L, .95); { const uv = pg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * L / .9); } add(pg, latG, mx, 1.85, mz, ry + Math.PI / 2);
    for (const y of [.3, 1.33, 2.35, h - .35]) add(new THREE.BoxGeometry(.22, .2, L), red, mx, y, mz, ry); add(new THREE.BoxGeometry(.16, h - 2.5, L), white, mx, 2.45 + (h - 2.5) / 2 - .1, mz, ry);
    const n = Math.max(1, Math.round(L / 2.1)); for (let k = 0; k <= n; k++) add(new THREE.BoxGeometry(.24, h, .24), red, a[0] + (b[0] - a[0]) * k / n, h / 2, a[1] + (b[1] - a[1]) * k / n, ry);
    if (roof) { const Fw = jpFrame([mx, mz], [b[0] - a[0], b[1] - a[1]]); jpRoof(grp, Fw, { ridge: 'f', hl: L / 2 + .25, hw: 1.15, y0: h - .05, yr: h + .75, type: 'kiri', mats: roofDark, th: .16, oni: false, ridgeW: .24, ridgeH: .22, period: .3 }); }
    for (let s = .5; s < L; s += 2.5) addCollider(a[0] + (b[0] - a[0]) * s / L, a[1] + (b[1] - a[1]) * s / L, .5); };
  // ---- 一の鳥居(서쪽 참도 입구 '住吉宮'): 굵고 곧은 肥前式 돌 도리이
  jpTorii(grp, [-520.5, -640.1], [.990, -.134], 5.4, 6.4, oldStone, { sori: .06, r: .42 });
  // ---- 手水舎 (OSM 826460743, 6×5.6m): 기둥 4 + 맞배 동판 지붕 + 돌 물확
  { const Ft = jpFrame([-614.1, -618.6], F.f); for (const s of [-2.3, 2.3]) for (const t of [-2.2, 2.2]) jpBox(grp, Ft, .28, 3.0, .28, red, s, t, 1.5); jpBox(grp, Ft, 1.4, .7, 3.2, stone, 0, 0, .35);
    jpRoof(grp, Ft, { ridge: 't', hl: 3.3, hw: 3.2, y0: 3.05, yr: 4.6, type: 'iri', irL: .6, irW: .45, y1: 3.7, mats: jpRoofMats('copper'), th: .22, oni: false, ridgeW: .3, ridgeH: .3, gable: red }); addCollider(-614.1, -618.6, 2.8); }
  // ---- 神門(3칸, 붉은 기둥) + 좌우 회랑 — OSM 826460746 (t -9.4 ~ 8.5)
  { const sG = 33.9, tG = -.6; for (const s of [sG - 1.7, sG + 1.7]) for (const t of [-3.3, -1.6, 1.6, 3.3]) { jpCyl(grp, F, .22, .23, 3.9, red, s, tG + t, 1.95, 12); }
    for (const s of [sG - 1.7, sG + 1.7]) { jpBox(grp, F, 7.4, .35, .3, red, s, tG, 3.75); jpBox(grp, F, 7.4, .25, .22, red, s, tG, 2.9); jpBox(grp, F, 7.4, .5, .12, white, s, tG, 3.3); }
    for (const sg of [-1, 1]) { jpBox(grp, F, 1.6, 1.4, .14, green, sG, tG + sg * 2.45, 1.0); jpBox(grp, F, 1.6, 1.3, .12, white, sG, tG + sg * 2.45, 2.2); }
    jpBox(grp, F, 8.2, .45, 4.6, stone, sG, tG, .22); for (const k of [0, 1, 2]) jpBox(grp, F, 3.4, .15, .5, stone, sG + 2.6 + k * .45, tG, .38 - k * .15);
    jpRoof(grp, F, { s0: sG, t0: tG, ridge: 't', hl: 5.6, hw: 3.7, y0: 4.05, yr: 7.0, type: 'iri', irL: .62, irW: .45, y1: 5.2, mats: roofDark, th: .35, gable: red });
    // 회랑: 신문 양옆으로 OSM 끝점까지
    wallRun(F.at(sG, tG + 3.6), F.at(sG, 8.5)); wallRun(F.at(sG, tG - 3.6), F.at(sG, -9.4));
    for (const sg of [-1, 1]) addCollider(...F.at(sG, tG + sg * 3), 1.2); }
  // ---- 拝殿: OSM 312866947 — 몸체 s -9.6~0 · t -12.3~11, 정면 向拝 s 0~3.6 (5칸 붉은 기둥, 흰 벽, 측면 녹색 살창, 회흑 팔작 지붕)
  { const T0 = -.6, wallTop = 4.5; jpBox(grp, F, 24.0, .8, 10.4, stone, -4.8, T0, .4);
    for (const s of [-9.4, -4.8, -.2]) for (let k = 0; k <= 5; k++) jpCyl(grp, F, .25, .26, wallTop - .8, red, s, T0 - 11.2 + k * 4.48, .8 + (wallTop - .8) / 2, 12);
    for (const sg of [-1, 1]) { jpBox(grp, F, .16, 1.0, 9.2, white, -4.8, T0 + sg * 11.2, 1.3); jpBox(grp, F, .12, 1.4, 9.2, green, -4.8, T0 + sg * 11.25, 2.5); jpBox(grp, F, .16, .9, 9.2, white, -4.8, T0 + sg * 11.2, 3.75); }
    jpBox(grp, F, 22.4, 3.5, .16, white, -9.4, T0, 2.6); for (const y of [1.0, 2.0, 3.3, 4.3]) { jpBox(grp, F, 22.6, .2, .3, red, -.2, T0, y > 2.5 ? y : 4.3); }
    jpBox(grp, F, 22.6, .5, .14, white, -.2, T0, 3.85); // 정면 상부 흰 소벽
    for (let k = 0; k < 4; k++) jpBox(grp, F, .14, 3.1, 9.0, new THREE.MeshStandardMaterial({ color: 0x9a3b28, roughness: .7 }), -4.8, T0 - 6.7 + k * 4.48, 2.3); // 안쪽 칸막이(그늘)
    jpBox(grp, F, 22.6, .12, .12, new THREE.MeshStandardMaterial({ color: 0xd8c89a }), .1, T0, 3.55); // 시메나와
    jpRoof(grp, F, { s0: -4.8, t0: T0, ridge: 't', hl: 14.4, hw: 7.6, y0: 4.6, yr: 10.6, type: 'iri', irL: .76, irW: .46, y1: 6.6, mats: roofDark, th: .4, gable: red });
    for (const t of [-5.4, 0, 5.4]) jpCyl(grp, F, .24, .25, 3.6, red, 3.3, T0 + t * 1.0, 1.6, 12);
    jpBox(grp, F, 12.2, .32, .3, red, 3.3, T0, 3.4); jpRoof(grp, F, { s0: 1.9, t0: T0, ridge: 't', hl: 6.8, hw: 2.4, y0: 3.75, yr: 5.3, type: 'kiri', mats: roofDark, th: .28, oni: false, ridgeW: .3, ridgeH: .3 });
    for (const [s, y] of [[4.2, .13], [3.7, .4], [3.2, .67]]) jpBox(grp, F, 8.0, .27, .55, stone, s, T0, y);
    jpBox(grp, F, 2.6, .8, .9, new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: .7 }), 1.2, T0, 1.2); // 賽銭箱
    addCollider(...F.at(-4.8, T0 - 6), 5.5); addCollider(...F.at(-4.8, T0 + 6), 5.5); addCollider(...F.at(-4.8, T0), 5.5); }
  // 녹색 지붕 석등(붉은 기둥) 2기 + 狛犬
  for (const t of [-8.6, 7.4]) { const p = F.at(7.5, t); add(new THREE.BoxGeometry(.9, .5, .9), stone, p[0], .25, p[1], F.ry); add(new THREE.BoxGeometry(.32, 3.3, .32), red, p[0], 2.1, p[1], F.ry); add(new THREE.BoxGeometry(.85, .8, .85), lamp, p[0], 4.1, p[1], F.ry); add(new THREE.BoxGeometry(.95, .08, .95), red, p[0], 3.7, p[1], F.ry);
    const c = add(new THREE.ConeGeometry(.95, .65, 4), green, p[0], 4.85, p[1], F.ry + Math.PI / 4); add(new THREE.SphereGeometry(.12, 8, 6), green, p[0], 5.25, p[1]); addCollider(p[0], p[1], .5); }
  for (const t of [-11.5, 10.3]) { const p = F.at(10.5, t); add(new THREE.BoxGeometry(1.2, 1.6, 1.2), stone, p[0], .8, p[1], F.ry); add(new THREE.SphereGeometry(.45, 10, 8).scale(1, 1.2, 1.3), stone, p[0], 2.1, p[1]); addCollider(p[0], p[1], .8); }
  // ---- 本殿 透塀 (OSM 1162734517) + 幣殿 + 本殿(住吉造: 곧은 맞배, 妻入り, 노송나무껍질 지붕, 붉은 기둥·흰 벽, 千木 + 鰹木 5)
  { const E = [[-669.6, -609.5], [-685.5, -608.0], [-687.2, -626.4], [-671.3, -627.9]]; for (let i = 1; i < 4; i++) wallRun(E[i - 1], E[i], 3.4); // 정면(배전 쪽)은 배전 뒤에 붙음
    const T0 = -.1; jpBox(grp, F, 7.2, 1.0, 3.6, white, -11.5, T0, 2.6); for (const t of [-3.5, 3.5]) jpBox(grp, F, .25, 4.2, .25, red, -11.5, T0 + t, 2.1);
    jpRoof(grp, F, { s0: -11.5, t0: T0, ridge: 'f', hl: 2.4, hw: 4.6, y0: 4.3, yr: 6.2, type: 'kiri', mats: hiwada, th: .3, oni: false, ridgeW: .35, ridgeH: .3 });
    jpBox(grp, F, 8.4, .9, 10.0, stone, -18.25, T0, .45);
    for (const s of [-22.4, -19.6, -16.9, -14.1]) for (const t of [-3.6, 0, 3.6]) jpBox(grp, F, .32, 4.0, .32, red, s, T0 + t, .9 + 2.0);
    for (const sg of [-1, 1]) { jpBox(grp, F, .14, 3.2, 8.2, white, -18.25, T0 + sg * 3.6, 2.5); jpBox(grp, F, .2, .25, 8.6, red, -18.25, T0 + sg * 3.62, 4.0); jpBox(grp, F, .2, .25, 8.6, red, -18.25, T0 + sg * 3.62, 1.05); }
    jpBox(grp, F, 7.0, 3.2, .14, white, -22.4, T0, 2.5); jpBox(grp, F, 7.0, 3.2, .14, white, -14.1, T0, 2.5); jpBox(grp, F, 1.8, 2.4, .1, new THREE.MeshStandardMaterial({ color: 0x5a2416, roughness: .6 }), -14.0, T0, 2.2);
    for (const s of [-14.1, -22.4]) { jpBox(grp, F, 7.4, .25, .22, red, s, T0, 4.0); jpBox(grp, F, .25, 3.4, .22, red, s, T0, 2.5); }
    jpRoof(grp, F, { s0: -18.25, t0: T0, ridge: 'f', hl: 5.6, hw: 4.9, y0: 4.4, yr: 9.0, type: 'kiri', exp: 1.0, mats: hiwada, th: .35, gableIn: .9, wallTop: 4.3, wallHW: 3.7, gable: white, oni: false, ridgeW: .5, ridgeH: .45 });
    const cm = hiwada.ridge, gold = new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: .4, metalness: .6 });
    for (const e of [-1, 1]) for (const sg of [-1, 1]) { const p = F.at(-18.25 + e * 5.45, T0); const b = new THREE.Mesh(new THREE.BoxGeometry(.14, 2.4, .32), cm); b.position.set(p[0], G + 9.55, p[1]); b.rotation.order = 'YXZ'; b.rotation.y = F.ry + Math.PI / 2; b.rotation.x = sg * .52; grp.add(b); }
    for (const s of [-3.6, -1.8, 0, 1.8, 3.6]) { const p = F.at(-18.25 + s, T0); const b = new THREE.Mesh(new THREE.CylinderGeometry(.2, .2, 1.5, 10), cm); b.position.set(p[0], G + 9.45, p[1]); b.rotation.order = 'YXZ'; b.rotation.y = F.ry; b.rotation.z = Math.PI / 2; grp.add(b); for (const e of [-1, 1]) { const g2 = new THREE.Mesh(new THREE.CylinderGeometry(.21, .21, .08, 10), gold); const q = F.at(-18.25 + s, T0 + e * .72); g2.position.set(q[0], G + 9.45, q[1]); g2.rotation.order = 'YXZ'; g2.rotation.y = F.ry; g2.rotation.z = Math.PI / 2; grp.add(g2); } }
    addCollider(...F.at(-18.25, T0), 5.0); }
  // ---- 祈願受付 · 신문 북쪽 건물(OSM 1162734515 / 1162734514): 흰 벽 + 붉은 기둥 + 회흑 팔작 지붕
  for (const [P, h] of [[[[-625.7, -635.1], [-632.5, -634.5], [-632.9, -638.8], [-626.1, -639.4]], 3.2], [[[-621.0, -616.1], [-619.7, -601.0], [-627.5, -600.3], [-627.8, -603.2], [-630.8, -602.9], [-631.6, -611.9], [-628.4, -612.2], [-628.7, -615.4]], 3.6]]) {
    buildFacadeBldg({ name: 'SumiyoshiHall', vols: [{ poly: P, y0: 0, y1: h, parapet: 0, floors: [{ h }], skin: { glass: 0x4a3a2c, wall: 0xf0ece2, mull: 0xc9442c, spand: .9, head: .5, pitch: 1.8, recess: .12, lit: .6, glow: 0xffd9a0, mullW: .2, mullD: .1 }, seed: 33 }] });
    let cx = 0, cz = 0; for (const [x, z] of P) { cx += x; cz += z; } cx /= P.length; cz /= P.length; let mnS = 1e9, mxS = -1e9, mnT = 1e9, mxT = -1e9; for (const [x, z] of P) { const s = (x - cx) * F.f[0] + (z - cz) * F.f[1], t = (x - cx) * F.n[0] + (z - cz) * F.n[1]; mnS = Math.min(mnS, s); mxS = Math.max(mxS, s); mnT = Math.min(mnT, t); mxT = Math.max(mxT, t); }
    const Fh = jpFrame([cx + F.f[0] * (mnS + mxS) / 2 + F.n[0] * (mnT + mxT) / 2, cz + F.f[1] * (mnS + mxS) / 2 + F.n[1] * (mnT + mxT) / 2], F.f), L = mxS - mnS, Wd = mxT - mnT;
    jpRoof(grp, Fh, { ridge: L > Wd ? 'f' : 't', hl: Math.max(L, Wd) / 2 + .8, hw: Math.min(L, Wd) / 2 + .8, y0: h, yr: h + Math.min(L, Wd) * .42, type: 'iri', irL: .7, irW: .45, mats: roofDark, th: .25, gable: red, oni: false, ridgeW: .3, ridgeH: .3 }); }
}
function SM_TREE_LIST() { const ex = []; for (let s = 6; s < 42; s += 6.5) for (const t of [-7.5, 7.5]) ex.push([-520.5 - .99 * s, -640.1 + .134 * s + t, 4.2]); return SM_TREES.concat(ex); } // 서쪽 참도 양옆(항공사진 범위 밖) 가로수
// ------------------------------------------------------------ 天神中央公園: 서쪽(잔디광장·분수광장, OSM 33111543) + 동쪽(貴賓館 광장·ハレノガーデン, OSM 96532534)
//  잔디: OSM landuse=grass 718362404 실측 외곽 / 수목: 국토지리원 항공사진(z18) 식생 마스크 → 수관 187그루
//  분수광장: 사진 'Tenjin Central Park the Fountain Plaza … 20250224' (옛 현청 터의 가는 토스카나식 돌기둥 + 계단식 수반 + 분수)
//  ハレノガーデン(2019): イースト 1117815257(유리 상점 1층, 앞 경사 잔디 1249145681~3) · ウエスト 1249145687(계단식 옥상 전망대, 아래 'pain stock'·'COFFEE COUNTY') · boat house 827790950 — 사진 Commons 'East Bldg / West Bldg / Boathouse of Hareno Garden …'
const TC_W = [[259.6, -217.7], [251.8, -204.0], [247.4, -183.5], [245.0, -165.2], [246.1, -151.3], [250.2, -134.2], [261.2, -107.0], [268.2, -90.6], [289.3, -37.2], [296.4, -33.8], [416.9, -68.1], [393.3, -155.2], [384.6, -187.1], [380.6, -202.0], [347.9, -193.0], [306.6, -181.7], [304.4, -183.2], [280.1, -199.0]];
const TC_E = [[261.0, 87.8], [232.7, 32.1], [238.9, 28.3], [229.0, 7.0], [243.5, 0.2], [242.5, -2.8], [239.0, -11.3], [237.5, -14.8], [233.7, -24.5], [213.2, -16.0], [205.4, -32.4], [172.9, -13.9], [142.4, 18.0], [125.4, 37.0], [133.6, 40.0], [150.5, 43.8], [166.5, 52.7], [172.4, 60.1], [178.0, 64.8], [185.7, 63.3], [204.6, 75.6], [223.6, 87.8], [235.6, 74.7], [247.9, 86.2], [249.1, 94.1]];
const TC_LAWN = [[361.9, -78.3], [370.7, -86.8], [375.7, -99.0], [376.9, -112.0], [373.1, -126.9], [369.3, -141.8], [366.9, -151.9], [360.4, -158.7], [352.8, -159.8], [340.7, -154.6], [335.9, -151.9], [328.9, -147.7], [321.0, -147.5], [312.4, -146.2], [299.2, -140.8], [294.7, -131.1], [300.4, -110.6], [303.9, -98.9], [305.9, -88.8], [308.2, -82.7], [316.5, -74.9], [320.7, -74.4], [330.7, -78.5], [336.6, -79.7], [345.9, -74.6]];
const TC_TREES = [[373.9,-191.5,6.0],[261.7,-130.9,6.0],[257.2,-137.4,6.0],[292.1,-53.5,6.0],[290.6,-142.8,6.0],[304.1,-72.3,5.9],[329.5,-165.2,5.7],[389.3,-93.2,5.6],[258.7,-150.8,5.5],[267.6,-194.0,5.5],[268.1,-109.6,5.5],[359.9,-192.0,5.3],[341.5,-173.1,5.2],[311.5,-150.3,5.0],[352.4,-180.6,5.0],[273.6,-127.9,4.8],[298.1,-144.3,4.8],[363.4,-61.4,4.6],[264.6,-124.0,4.6],[277.1,-140.9,4.6],[355.4,-73.3,4.5],[389.8,-74.3,4.5],[286.6,-81.3,4.5],[292.6,-60.9,4.5],[286.1,-68.8,4.5],[372.4,-169.7,4.5],[325.5,-150.8,4.3],[288.6,-88.2,4.2],[346.5,-160.7,4.2],[319.0,-150.3,4.2],[293.6,-124.0,4.0],[293.1,-46.0,4.0],[369.9,-67.9,4.0],[375.9,-76.3,4.0],[280.6,-115.5,4.0],[281.1,-134.4,4.0],[268.1,-146.3,4.0],[251.7,-155.8,4.0],[371.4,-144.8,3.9],[333.5,-153.8,3.9],[322.5,-163.7,3.9],[367.9,-157.7,3.8],[273.1,-198.5,3.8],[299.1,-55.4,3.7],[252.2,-187.5,3.7],[384.4,-78.8,3.5],[316.5,-163.2,3.5],[338.0,-167.2,3.5],[366.4,-190.0,3.5],[324.0,-44.0,3.5],[368.9,-62.4,3.5],[292.6,-66.4,3.5],[364.4,-70.3,3.5],[306.0,-81.8,3.5],[371.9,-83.7,3.5],[300.6,-99.1,3.5],[378.4,-102.1,3.5],[266.1,-116.0,3.5],[260.2,-144.3,3.5],[369.9,-149.3,3.5],[340.5,-157.7,3.5],[375.9,-184.6,3.5],[379.9,-187.0,3.5],[265.1,-187.5,3.5],[269.1,-202.9,3.5],[370.9,-72.8,3.2],[279.6,-79.3,3.2],[373.9,-132.4,3.2],[360.4,-161.2,3.2],[353.9,-161.7,3.2],[371.4,-175.1,3.2],[250.7,-177.1,3.2],[383.9,-181.6,3.2],[354.4,-188.5,3.2],[381.4,-191.0,3.2],[368.4,-196.5,3.2],[295.6,-119.5,3.1],[354.4,-172.6,3.1],[330.5,-45.5,3.1],[346.0,-168.7,3.1],[257.7,-172.6,3.1],[340.0,-48.0,3.0],[344.5,-62.4,3.0],[359.9,-69.8,3.0],[292.6,-70.8,3.0],[360.4,-75.8,3.0],[280.1,-84.2,3.0],[299.6,-107.1,3.0],[282.1,-107.1,3.0],[282.6,-111.1,3.0],[298.1,-112.1,3.0],[371.9,-139.4,3.0],[265.6,-150.8,3.0],[367.9,-186.0,3.0],[263.2,-210.4,3.0],[275.6,-83.2,2.8],[272.1,-102.1,2.8],[378.4,-106.6,2.8],[288.6,-115.0,2.8],[261.2,-119.5,2.8],[269.1,-131.9,2.8],[362.9,-158.2,2.8],[372.4,-160.2,2.8],[377.9,-169.7,2.8],[364.9,-183.1,2.8],[263.2,-199.0,2.8],[316.5,-64.4,2.6],[382.9,-91.2,2.6],[288.6,-135.9,2.6],[305.5,-151.3,2.6],[256.7,-160.2,2.6],[253.7,-174.1,2.6],[385.9,-176.1,2.6],[375.9,-198.5,2.6],[320.0,-45.5,2.5],[376.4,-57.9,2.5],[357.4,-60.9,2.5],[353.9,-60.9,2.5],[332.5,-67.4,2.5],[312.0,-74.8,2.5],[372.9,-88.2,2.5],[377.9,-110.1,2.5],[275.6,-116.5,2.5],[272.1,-116.5,2.5],[375.4,-123.0,2.5],[254.2,-130.4,2.5],[266.1,-136.9,2.5],[380.9,-167.7,2.5],[247.7,-174.1,2.5],[336.0,-64.4,2.4],[343.0,-66.4,2.4],[325.0,-66.9,2.4],[319.0,-71.8,2.4],[335.0,-72.3,2.4],[285.6,-96.7,2.4],[285.1,-117.5,2.4],[255.7,-126.5,2.4],[285.1,-127.9,2.4],[373.9,-128.4,2.4],[295.6,-152.8,2.4],[272.1,-154.8,2.4],[317.5,-158.7,2.4],[341.5,-162.2,2.4],[371.9,-198.5,2.4],[226.4,38.4,6.0],[223.5,69.1,6.0],[236.9,54.3,5.1],[189.6,57.7,5.0],[201.5,-23.5,5.0],[161.2,18.6,4.9],[231.9,-0.2,3.7],[237.4,0.3,3.5],[140.8,39.4,3.5],[217.5,-10.6,3.5],[223.0,76.5,3.2],[230.4,32.0,3.2],[208.5,-21.0,3.2],[205.0,-28.4,3.2],[216.5,67.1,3.1],[185.1,51.8,3.1],[183.6,-17.0,3.1],[235.9,60.7,3.0],[195.6,55.3,3.0],[227.9,-7.6,3.0],[221.0,33.5,2.8],[181.1,50.8,2.6],[139.3,35.5,2.6],[148.8,21.1,2.6],[206.5,53.8,2.5],[169.7,44.9,2.5],[166.2,44.9,2.5],[162.7,44.9,2.5],[159.2,44.9,2.5],[151.2,35.5,2.5],[162.7,8.2,2.5],[163.2,5.3,2.5],[231.4,-4.6,2.5],[241.9,58.7,2.4],[211.0,58.7,2.4],[239.9,48.8,2.4],[194.6,48.3,2.4],[223.0,44.9,2.4],[233.9,37.4,2.4],[160.2,24.6,2.4],[213.0,-9.6,2.4],[210.0,-15.0,2.4],[178.1,-15.0,2.4]];
function buildTenjinPark() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'TenjinPark'; scene.add(grp);
  const add = (g, m, x, y, z, ry = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, G + y, z); o.rotation.y = ry; o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
  const pave = new THREE.MeshStandardMaterial({ map: kgTex('kgPave'), color: 0x9f9a91, roughness: .85 }), soil = new THREE.MeshStandardMaterial({ map: kgTex('smSand'), color: 0x8f8775, roughness: 1 });
  const lawnM = new THREE.MeshStandardMaterial({ color: 0x5f8a3e, roughness: 1 }), granite = new THREE.MeshStandardMaterial({ color: 0x8e8a82, roughness: .88 }), colM = new THREE.MeshStandardMaterial({ color: 0x8e8a82, roughness: .85 });
  const water = new THREE.MeshStandardMaterial({ color: 0x4f6f7c, roughness: .05, metalness: .5, transparent: true, opacity: .85 }), jetM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .2, transparent: true, opacity: .45, depthWrite: false });
  // ---- 서쪽: 흙 포장 + 잔디광장(경계석) + 분수광장
  kgFlat(grp, TC_W, soil, .06, 3);
  kgFlat(grp, TC_LAWN, lawnM, .14, 4);
  for (let i = 0; i < TC_LAWN.length; i++) { const a = TC_LAWN[i], b = TC_LAWN[(i + 1) % TC_LAWN.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); add(new THREE.BoxGeometry(.22, .2, L), granite, (a[0] + b[0]) / 2, .1, (a[1] + b[1]) / 2, Math.atan2(b[0] - a[0], b[1] - a[1])); }
  { // 분수광장(OSM fountain 노드 301.5,-172.7): 화강석 단 + 수반 2단 + 돌기둥 8 + 분수 물줄기
    const cx = 301.5, cz = -172.7; kgFlat(grp, [[cx - 13, cz - 9], [cx + 13, cz - 9], [cx + 13, cz + 9], [cx - 13, cz + 9]], pave, .08, 3);
    for (const [dx, dz, w, d] of [[-6.5, -1.5, 10, 7], [6.5, -2.5, 9, 6]]) { add(new THREE.BoxGeometry(w + .8, .55, d + .8), granite, cx + dx, .27, cz + dz); const wp = add(new THREE.BoxGeometry(w, .05, d), water, cx + dx, .5, cz + dz); wp.castShadow = false;
      for (let k = 0; k < 4; k++) { const j = add(new THREE.CylinderGeometry(.05, .18, 2.2 + (k % 2) * .9, 8), jetM, cx + dx - w / 3 + k * w / 4.5, 1.6, cz + dz + ((k % 2) - .5) * 1.2); j.castShadow = false; } }
    for (const [k, s] of [[0, .45], [1, .9], [2, 1.35]]) add(new THREE.BoxGeometry(5.0, .45, 1.0), granite, cx, s * .5 + .05, cz + 4.6 - k * 1.0); // 가운데 계단
    for (const [dx, dz, h] of [[-11, 3, 6.6], [-8, 3.5, 6.6], [-3.2, 3.8, 6.8], [3.2, 3.8, 6.8], [8, 3.5, 6.6], [11, 2.8, 6.4], [-2.2, -6.5, 6.2], [10.5, -6.0, 6.0]]) { const x = cx + dx, z = cz + dz; add(new THREE.BoxGeometry(1.25, .8, 1.25), colM, x, .9, z); add(new THREE.CylinderGeometry(.36, .44, h, 18), colM, x, 1.3 + h / 2, z); add(new THREE.CylinderGeometry(.52, .4, .3, 18), colM, x, 1.3 + h + .15, z); add(new THREE.BoxGeometry(1.1, .22, 1.1), colM, x, 1.3 + h + .41, z); addCollider(x, z, .7); } }
  // 공원 안 소형 건물(OSM 외곽): 화장실·관리동·창고 — 콘크리트 + 작은 창
  for (const [P, h] of [[[[279.9, -99.9], [281.2, -96.3], [279.0, -95.5], [280.2, -92.2], [282.4, -93.0], [283.9, -89.1], [277.1, -86.6], [273.2, -97.4]], 3.4], [[[384.4, -148.8], [379.2, -147.5], [377.0, -156.2], [382.3, -157.4]], 3.2], [[[284.3, -122.7], [279.1, -121.5], [277.6, -127.5], [282.9, -128.8]], 3.4], [[[302.6, -68.1], [303.6, -62.8], [297.4, -61.6], [296.4, -66.9]], 3.6], [[[398.0, -99.9], [392.1, -98.3], [390.5, -104.3], [396.4, -105.9]], 3.0], [[[407.0, -88.2], [407.4, -85.4], [404.1, -85.0], [403.7, -87.7]], 2.4], [[[274.3, -153.0], [272.5, -152.6], [272.7, -151.6], [270.4, -151.1], [268.9, -157.5], [273.0, -158.5]], 2.6], [[[271.3, -142.0], [268.5, -141.3], [267.4, -146.3], [270.2, -146.9]], 2.6]])
    buildFacadeBldg({ name: 'TenjinParkBldg', vols: [{ poly: P, y0: 0, y1: h, parapet: .2, floors: [{ h }], skin: { glass: 0x39444a, wall: 0xa9a49a, mull: 0x5f6266, punched: true, ww: 1.0, wh: .6, sill: 2.0, pitch: 2.4, recess: .1, lit: .3, minLen: 2.0 }, seed: h * 10 | 0 }] });
  { const r = add(new THREE.BoxGeometry(9.8, .22, 4.2), new THREE.MeshStandardMaterial({ color: 0x6b6f72, roughness: .6, metalness: .3 }), 380.8, 3.0, -66.7, Math.atan2(-9.5, -2.4)); for (const [x, z] of [[385.0, -68.2], [376.6, -66.0], [385.8, -65.4], [377.4, -63.2]]) add(new THREE.CylinderGeometry(.08, .08, 3.0, 8), granite, x, 1.5, z); } // 파고라 지붕(OSM building=roof)
  // 기념비(OSM historic=memorial): 福岡県庁跡·旧福岡県庁跡·福岡藩刑場跡·福岡城 堀の跡
  for (const [x, z, h] of [[391.3, -80.7, 2.2], [289.6, -169.8, 1.8], [267.8, -191.1, 1.6], [280.2, -73.2, 1.4], [298.8, -89.2, 1.4], [263.3, -149.3, 1.4]]) { add(new THREE.BoxGeometry(1.4, .3, .9), granite, x, .15, z); add(new THREE.BoxGeometry(.8, h, .35), new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: .9 }), x, .3 + h / 2, z); addCollider(x, z, .7); }
  // 잔디광장 가장자리 벤치
  { const bm = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: .8 }); for (let i = 0; i < TC_LAWN.length; i += 2) { const a = TC_LAWN[i], b = TC_LAWN[(i + 1) % TC_LAWN.length], mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, L = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / L * fkPolyOrient(TC_LAWN), nz = (b[0] - a[0]) / L * fkPolyOrient(TC_LAWN), ry = Math.atan2(b[0] - a[0], b[1] - a[1]); add(new THREE.BoxGeometry(.5, .08, 1.8), bm, mx + nx * 1.6, .45, mz + nz * 1.6, ry); add(new THREE.BoxGeometry(.4, .4, .2), granite, mx + nx * 1.6, .2, mz + nz * 1.6, ry); } }
  // ---- 동쪽: 화강석 광장 + 貴賓館 둘레 원형 돌벽(항공사진) + ハレノガーデン 3동
  kgFlat(grp, TC_E, pave, .06, 3.2);
  { const cx = 188.6, cz = 10.7, R = 20.5; for (let k = 0; k < 40; k++) { const a0 = k / 40 * Math.PI * 2, a1 = (k + 1) / 40 * Math.PI * 2, am = (a0 + a1) / 2; if (Math.abs(Math.sin(am - .5)) < .12 || Math.abs(Math.sin(am - 2.6)) < .1) continue; // 출입 틈 2곳
      const x = cx + Math.cos(am) * R, z = cz + Math.sin(am) * R; add(new THREE.BoxGeometry(.7, .55, R * (a1 - a0) + .05), granite, x, .27, z, Math.atan2(-Math.sin(am), Math.cos(am))); }
    const gr = new THREE.RingGeometry(0, R - .4, 48); gr.rotateX(-Math.PI / 2); const gm = new THREE.Mesh(gr, new THREE.MeshStandardMaterial({ map: kgTex('smSand'), color: 0x9a8f78, roughness: 1 })); gm.position.set(cx, G + .075, cz); gm.receiveShadow = true; grp.add(gm); }
  // 경사 잔디(앞에서 뒤로 0 → 0.8m)
  for (const P of [[[211.1, 60.4], [205.0, 53.2], [213.9, 43.5], [212.0, 53.1]], [[218.1, 49.1], [234.4, 68.1], [223.3, 79.3], [216.1, 74.2], [214.9, 65.7], [216.2, 54.1]], [[219.3, 38.6], [228.0, 33.9], [254.4, 82.0], [251.1, 80.3], [225.9, 47.2], [221.0, 40.5]]]) {
    const tris = triPoly([P]); let mnx = 1e9; for (const [x] of P) mnx = Math.min(mnx, x); const pos = []; for (let i = 0; i < tris.length; i += 3) pos.push(tris[i], G + .12 + .7 * THREE.MathUtils.clamp((tris[i] - mnx) / 18, 0, 1), tris[i + 2]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, lawnM); m.material.side = THREE.DoubleSide; m.receiveShadow = true; grp.add(m);
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); add(new THREE.BoxGeometry(.25, .35, L), granite, (a[0] + b[0]) / 2, .17, (a[1] + b[1]) / 2, Math.atan2(b[0] - a[0], b[1] - a[1])); } }
  // ハレノガーデン イースト: 유리 상점 1층 + 얇은 검은 처마 지붕
  buildFacadeBldg({ name: 'HarenoEast', vols: [{ poly: [[213.3, 79.2], [212.7, 67.3], [201.6, 54.8], [195.6, 59.4], [189.0, 62.9]], y0: 0, y1: 3.6, parapet: .25, parapetCol: 0x2a2c2e, floors: [{ h: 3.6, kind: 'shop' }], skin: { glass: 0x6d655a, wall: 0x2a2c2e, mull: 0x3a3c3e, spand: .25, head: .35, pitch: 2.2, recess: .2, lit: .9, glow: 0xffd59a, minLen: 1.5 }, seed: 91 }] });
  { const P = kgOffsetPoly([[213.3, 79.2], [212.7, 67.3], [201.6, 54.8], [195.6, 59.4], [189.0, 62.9]], .9); const sh = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))); const g = new THREE.ExtrudeGeometry(sh, { depth: .25, bevelEnabled: false }); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: .6 })); m.position.y = G + 3.6; m.castShadow = true; grp.add(m); }
  // ハレノガーデン ウエスト: 3.5m 상자 + 북동쪽으로 올라가는 계단식 스탠드 + 옥상 난간, 아래 실제 매장 글자
  { const P = [[221.3, 26.3], [225.3, 21.7], [225.2, 18.5], [225.1, 13.0], [227.6, 10.0], [236.3, 26.8], [224.6, 32.3]];
    buildFacadeBldg({ name: 'HarenoWest', vols: [{ poly: P, y0: 0, y1: 3.5, parapet: 0, floors: [{ h: 3.5, kind: 'shop' }], skin: { glass: 0x5d4a38, wall: 0xa7a59f, mull: 0x3a3c3e, spand: .3, head: .4, pitch: 2.0, recess: .25, lit: .9, glow: 0xffd59a }, seed: 92 }] });
    const Fw = jpFrame([229.8, 19.0], [-.89, .46]); const stM = new THREE.MeshStandardMaterial({ color: 0xb4b1aa, roughness: .85 }), rail = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: .7, roughness: .35 });
    for (let k = 0; k < 9; k++) jpBox(grp, Fw, 6.0, .39 * (k + 1), .55, stM, -6.4 + k * .55, 0, .39 * (k + 1) / 2); // 계단식 스탠드
    for (const t of [-3, 3]) { const p0 = Fw.at(-6.6, t), p1 = Fw.at(-1.6, t); const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); const r = add(new THREE.BoxGeometry(.05, .05, L * 1.15), rail, (p0[0] + p1[0]) / 2, 2.6, (p0[1] + p1[1]) / 2, Fw.ry); r.rotation.order = 'YXZ'; r.rotation.x = Math.atan2(3.5, L) * -1; }
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); add(new THREE.BoxGeometry(.05, 1.1, L), new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: .7, roughness: .35, transparent: true, opacity: .55 }), (a[0] + b[0]) / 2, 4.05, (a[1] + b[1]) / 2, Math.atan2(b[0] - a[0], b[1] - a[1])); }
    ntText('pain stock', '#f2efe6', .32, 227.1, 2.9, 16.2, .89, -.46, { font: 'Georgia,serif', w: 400, d: .03 }); ntText('COFFEE COUNTY', '#f2efe6', .28, 225.3, 2.9, 26.7, .41, .91, { d: .03 }); }
  // boat house: 유리 1층 + 금속 맞배지붕 + 'boat house' 글자(사진)
  { const P = [[240.1, 95.6], [228.4, 88.1], [234.5, 78.7], [246.2, 86.2]]; buildFacadeBldg({ name: 'Boathouse', vols: [{ poly: P, y0: 0, y1: 3.4, parapet: 0, floors: [{ h: 3.4, kind: 'shop' }], skin: { glass: 0x6a6052, wall: 0x3a3c3e, mull: 0x2e3032, spand: .4, head: .5, pitch: 1.6, recess: .15, lit: .9, glow: 0xffd59a }, seed: 93 }] });
    const Fb = jpFrame([237.3, 87.15], [5.85, -9.45]); jpRoof(grp, Fb, { ridge: 't', hl: 7.6, hw: 4.2, y0: 3.4, yr: 5.1, type: 'kiri', exp: 1.0, mats: (() => { const t = new THREE.MeshStandardMaterial({ map: jpStripeTex('seam', '#585c60', '#3e4246'), roughness: .45, metalness: .6, side: THREE.DoubleSide }); return { top: t, soffit: new THREE.MeshStandardMaterial({ color: 0xd9d4ca, side: THREE.DoubleSide }), ridge: new THREE.MeshStandardMaterial({ color: 0x3e4246, metalness: .5 }) }; })(), th: .12, oni: false, ridgeW: .15, ridgeH: .12, period: .45 });
    { const p = Fb.at(4.25, 0); ntText('boat house', '#f2efe6', .3, p[0], 3.05, p[1], Fb.f[0], Fb.f[1], { font: 'Georgia,serif', w: 400, d: .03 }); } }
}
// ------------------------------------------------------------ キャナルシティ博多 イーストビル (2011 개업 → 2023-05 폐관 → 2026-09-04 기존 건물로 영업 재개: GLOBAL WORK·LOWYA 등 16개 점포)
//  외곽: OSM 611035922(4층) — 북쪽동 611188199 · 남쪽동 611188201, 두 동 사이 '이스트 캐널' 보행가로(유리 지붕) / 높이: PLATEAU bldg_777f682f 18.0m
//  본관 연결: OSM 611035923 보행교(layer 1) — 비즈니스센터 2층과 잇는 유리 연결통로
//  외관(Commons 'East Canal from Entrance of Hakata Police Station Crossroads', 'East side of East Canal at night 20140925', 'Entrance of Hakata Police Station INT WSW … 20240520'):
//   1층 전면 유리 + 2~4층 벽면 녹화(그린월), 두 동 사이 흰 철골 트러스 + 유리 지붕. 재개장 후 새 간판 배치는 확인하지 못해 글자는 넣지 않음
function cceWallBand(grp, P, y0, y1, mat, us = 3, vs = 3) { const sg = fkPolyOrient(P), pos = [], uv = [], nrm = []; let acc = 0;
  for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < .05) continue; const nx = (z2 - z1) / L * sg, nz = -(x2 - x1) / L * sg;
    if (sg < 0) { pos.push(x1, y0, z1, x2, y0, z2, x2, y1, z2, x1, y0, z1, x2, y1, z2, x1, y1, z1); } else { pos.push(x1, y0, z1, x2, y1, z2, x2, y0, z2, x1, y0, z1, x1, y1, z1, x2, y1, z2); } const u0 = acc / us, u1 = (acc + L) / us, v0 = y0 / vs, v1 = y1 / vs; if (sg < 0) uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); else uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1); for (let k = 0; k < 6; k++) nrm.push(nx, 0, nz); acc += L; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); const m = new THREE.Mesh(g, mat); m.position.y = groundY; m.castShadow = m.receiveShadow = true; grp.add(m); return m; }
function buildCanalEast() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'CanalEast'; scene.add(grp);
  const N = [[-476.8, -146.0], [-469.3, -143.4], [-469.5, -139.8], [-498.6, -125.7], [-493.5, -115.9], [-490.7, -116.3], [-487.9, -110.3], [-490.5, -108.6], [-485.7, -99.9], [-502.2, -93.4], [-502.3, -90.5], [-507.7, -88.1], [-514.7, -103.8], [-520.8, -100.9], [-546.5, -118.5], [-556.2, -104.5], [-586.2, -123.2], [-579.0, -129.5], [-545.9, -123.3], [-531.0, -121.6], [-518.8, -123.8], [-506.1, -127.8], [-493.4, -133.2], [-486.2, -136.7], [-489.2, -139.9]];
  const S = [[-486.5, -149.9], [-494.9, -144.8], [-497.9, -145.8], [-507.8, -145.8], [-523.8, -142.9], [-544.2, -142.9], [-549.2, -143.1], [-551.2, -132.7], [-577.8, -135.8], [-585.9, -148.3], [-575.9, -167.3], [-554.8, -158.5], [-545.2, -176.6]];
  const H = 18.0, GF = 5.0;
  const greenM = new THREE.MeshStandardMaterial({ map: kgTex('cceGreen', (g, w, h) => { g.fillStyle = '#2d4325'; g.fillRect(0, 0, w, h); const R = rng(21); for (let i = 0; i < 5200; i++) { const v = R(); g.fillStyle = v < .4 ? '#3f5a30' : v < .7 ? '#24361d' : v < .9 ? '#55703c' : '#6b8746'; const s = 2 + R() * 5; g.beginPath(); g.ellipse(R() * w, R() * h, s, s * .7, R() * 3, 0, 7); g.fill(); } g.strokeStyle = 'rgba(20,24,20,.55)'; g.lineWidth = 2; for (let y = 0; y < h; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } for (let x = 0; x < w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } }, 512, 512), roughness: 1, side: THREE.DoubleSide });
  const stripeM = new THREE.MeshStandardMaterial({ map: kgTex('cceStripes', (g, w, h) => { const cols = ['#e6d23c', '#e9b23a', '#d9802f', '#8c7896', '#efe07a', '#a07a5c', '#e2c53a', '#7d6a8e']; const R = rng(77); let y = 0; while (y < h) { const bh = 8 + R() * 26; g.fillStyle = cols[Math.floor(R() * cols.length)]; g.fillRect(0, y, w, bh); y += bh; }
      g.fillStyle = 'rgba(255,255,255,.10)'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 1, h); g.fillStyle = '#3a4048'; for (const yy of [60, 150, 240, 330]) for (let x = 20; x < w; x += 92) if (R() < .55) g.fillRect(x, yy, 14, 20); }, 256, 400), roughness: .75 });
  const skin = { glass: 0x9fb2bb, wall: 0x2b2e31, mull: 0x34383c, spand: .35, head: .6, pitch: 2.4, recess: .25, lit: .95, glow: 0xffefd2, minLen: 1.6 };
  for (const [P, nm] of [[N, 'N'], [S, 'S']]) {
    buildFacadeBldg({ name: 'CanalEast' + nm, vols: [{ poly: P, y0: 0, y1: GF, parapet: 0, floors: [{ h: GF, kind: 'shop' }], skin, seed: nm === 'N' ? 101 : 102 }] });
    const Po = kgOffsetPoly(P, .15);
    // 북동 동 바깥면(주차장 공터·管絃通り 쪽) = 노랑·주황·보라 불규칙 가로 띠 타일(커먼즈 'Kangen Dōri ENE from Gionmachi 276th St' 2024 + 사용자 사진),
    //  캐널시티·두 동 사이 보행가로 쪽 = 벽면녹화(nikkenren 21-008: 3·4F 리프월 녹화)
    if (nm === 'N') { const sgN = fkPolyOrient(Po); tj3Line(grp, Po.slice(2, 18), sgN, GF + .35, H, stripeM, 9, 12.65); tj3Line(grp, Po.slice(17).concat(Po.slice(0, 3)), sgN, GF + .35, H, greenM, 4, 4); }
    else cceWallBand(grp, Po, GF + .35, H, greenM, 4, 4); // 2~4층 벽면 녹화
    const Pc = kgOffsetPoly(P, .9); { const sh = new THREE.Shape(Pc.map(([x, z]) => new THREE.Vector2(x, -z))); sh.holes.push(new THREE.Path(Po.map(([x, z]) => new THREE.Vector2(x, -z)))); const g = new THREE.ExtrudeGeometry(sh, { depth: .35, bevelEnabled: false }); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: .6 })); m.position.y = G + GF; m.castShadow = true; grp.add(m); } // 1층 위 흰 차양
    { const sh = new THREE.Shape(Po.map(([x, z]) => new THREE.Vector2(x, -z))); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); const r = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x8e9194, roughness: .9, side: THREE.DoubleSide })); r.position.y = G + H; grp.add(r);
      const pa = kgOffsetPoly(P, .15); cceWallBand(grp, pa, H, H + 1.0, new THREE.MeshStandardMaterial({ color: 0x3a3e41, roughness: .7, side: THREE.DoubleSide })); } // 옥상 + 파라펫
    // 그린월 속 창(층마다 드문드문 어두운 띠)
    { const sg = fkPolyOrient(Po), R = rng(nm === 'N' ? 5 : 6), wm = new THREE.MeshStandardMaterial({ color: 0x1e2428, roughness: .2, metalness: .5, emissive: 0xffe6c0, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(wm);
      for (let i = 0; i < Po.length; i++) { if (nm === 'N' && i >= 2 && i < 17) continue; const [x1, z1] = Po[i], [x2, z2] = Po[(i + 1) % Po.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < 8) continue; const nx = (z2 - z1) / L * sg, nz = -(x2 - x1) / L * sg;
        for (const y of [8.6, 12.9]) { if (R() < .45) continue; const w = Math.min(L * .4, 4 + R() * 8), s = (L - w) * R(); const b = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, .1), wm); b.position.set(x1 + (x2 - x1) * (s + w / 2) / L + nx * .05, G + y, z1 + (z2 - z1) * (s + w / 2) / L + nz * .05); b.rotation.y = Math.atan2(nx, nz); grp.add(b); } } }
    const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: H, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
  // 두 동 사이 '이스트 캐널' 보행가로: 흰 철골 아치 트러스 + 유리 지붕(높이 16~17.5m)
  { const A = [[-486.2, -136.7], [-493.4, -133.2], [-506.1, -127.8], [-518.8, -123.8], [-531.0, -121.6], [-545.9, -123.3], [-579.0, -129.5]], B = [[-494.9, -144.8], [-497.9, -145.8], [-507.8, -145.8], [-523.8, -142.9], [-544.2, -142.9], [-549.2, -143.1], [-577.8, -135.8]];
    const white = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: .4, metalness: .4 }), glassR = new THREE.MeshStandardMaterial({ color: 0xcfe0e6, roughness: .05, metalness: .3, transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false });
    const lerpP = (P, t) => { let tot = 0; const seg = []; for (let i = 1; i < P.length; i++) { const l = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); seg.push(l); tot += l; } let d = t * tot; for (let i = 0; i < seg.length; i++) { if (d <= seg[i] || i === seg.length - 1) { const k = Math.min(1, d / seg[i]); return [P[i][0] + (P[i + 1][0] - P[i][0]) * k, P[i][1] + (P[i + 1][1] - P[i][1]) * k]; } d -= seg[i]; } };
    const pos = []; const n = 22; let prev = null;
    for (let k = 0; k <= n; k++) { const a = lerpP(A, k / n), b = lerpP(B, k / n), L = Math.hypot(b[0] - a[0], b[1] - a[1]); const arc = []; for (let j = 0; j <= 8; j++) { const t = j / 8; arc.push([a[0] + (b[0] - a[0]) * t, 16 + Math.sin(Math.PI * t) * 1.6, a[1] + (b[1] - a[1]) * t]); }
      for (let j = 0; j < 8; j++) { const p = arc[j], q = arc[j + 1], l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]); const bm = new THREE.Mesh(new THREE.BoxGeometry(.18, .32, l), white); bm.position.set((p[0] + q[0]) / 2, G + (p[1] + q[1]) / 2, (p[2] + q[2]) / 2); bm.lookAt(q[0], G + q[1], q[2]); grp.add(bm); }
      if (prev) for (let j = 0; j < 8; j++) { const p0 = prev[j], p1 = prev[j + 1], q0 = arc[j], q1 = arc[j + 1]; pos.push(...p0, ...q0, ...q1, ...p0, ...q1, ...p1); }
      if (k % 2 === 0) for (const p of [arc[0], arc[8]]) { const col = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, 16, 8), white); col.position.set(p[0], G + 8, p[2]); grp.add(col); }
      prev = arc; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((v, i) => i % 3 === 1 ? v + G : v), 3)); g.computeVertexNormals(); grp.add(new THREE.Mesh(g, glassR));
    const fl = [...A, ...B.slice().reverse()]; kgFlat(grp, fl, new THREE.MeshStandardMaterial({ map: kgTex('kgPave'), color: 0xa49f96, roughness: .85 }), .08, 3); }
  // 캐널시티 ↔ 이스트빌 보행교 — OSM way 611035923 (-481.7,-148.6)→(-460.1,-184.3), 祇園町276号線 위를 한 번에 건넘
  //  스트리트뷰(2024.12) 대조: 회색 거더 + 유리 난간 + 평지붕, 양옆 경사 스트럿(V자 반복). 이스트빌 쪽 끝 = 두 동 사이 통로 입구의 갈색 코어(엘리베이터)·흰 원기둥,
  //  캐널시티 쪽 끝 = 비즈니스센터빌과 캐널시티 博多ウォーク 사이 2층 데크(베이지 띠 + 갈색 원기둥), 데크에서 지상 계단(OSM 1123116560)
  { let n = 0; const t = () => { const r = world.canal; if (!r) { if (++n < 7200) setTimeout(t, 500); return; } const o = r.getObjectByName('connector'); if (o) { o.visible = false; o.traverse(m => { const i = colliders.indexOf(m); if (i >= 0) colliders.splice(i, 1); }); } }; t(); } // GLB가 도로 한가운데 세운 갈색 상자 제거
  { const A = [-481.7, -148.6], B = [-460.1, -184.3], dx = B[0] - A[0], dz = B[1] - A[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, px = uz, pz = -ux, yaw = Math.atan2(ux, uz);
    const W = 5.0, YB = 4.9, YF = 6.2, YR = 9.8, at = (s, t) => [A[0] + ux * s + px * t, A[1] + uz * s + pz * t];
    const mG = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: .55, metalness: .35 }), mR = new THREE.MeshStandardMaterial({ color: 0xd3d6d7, roughness: .5, metalness: .3 }), mGl = new THREE.MeshStandardMaterial({ color: 0xa9c4c9, roughness: .05, metalness: .3, transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false });
    const box = (w, h, d, m, s, t, y) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); const [x, z] = at(s, t); b.position.set(x, G + y, z); b.rotation.y = yaw; b.castShadow = b.receiveShadow = true; grp.add(b); return b; };
    box(W, YF - YB, L + 1.2, mG, L / 2, 0, (YB + YF) / 2);                 // 거더(바닥판 포함)
    box(W + 1.0, .3, L + 1.6, mR, L / 2, 0, YR + .15);                       // 평지붕(처마 50cm)
    for (const t of [-W / 2, W / 2]) { box(.05, 1.1, L, mGl, L / 2, t, YF + .55).castShadow = false; box(.12, .1, L, mR, L / 2, t, YF + 1.12); }
    // 경사 스트럿: 3.2m마다 기울기를 바꿔 V자 반복 (InstancedMesh 1개)
    { const st = []; for (let s = .8, k = 0; s < L; s += 3.2, k++) for (const t of [-W / 2 + .1, W / 2 - .1]) st.push([s, t, k % 2 ? 1 : -1]);
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(.22, 1, .32), mR, st.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
      st.forEach(([s, t, sg2], i) => { const [x0, z0] = at(s, t), [x1, z1] = at(s + sg2 * 1.6, t), a3 = new THREE.Vector3(x0, G + YF, z0), b3 = new THREE.Vector3(x1, G + YR, z1), d = b3.clone().sub(a3), l = d.length(); Q.setFromUnitVectors(Y, d.normalize()); M4.compose(a3.add(b3).multiplyScalar(.5), Q, new THREE.Vector3(1, l, 1)); im.setMatrixAt(i, M4); }); im.castShadow = true; grp.add(im); }
    // 이스트빌 쪽: 갈색 코어(엘리베이터, 1층 문) + 흰 원기둥
    { const mB = new THREE.MeshStandardMaterial({ color: 0x7c5d50, roughness: .8 }); box(4.6, YR + .3, 4.2, mB, -1.6, 0, (YR + .3) / 2); const dr = box(2.4, 2.6, .1, new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: .4, metalness: .3 }), .55, 0, 1.3); dr.castShadow = false;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(.6, .6, YR, 20), new THREE.MeshStandardMaterial({ color: 0xe6e8e8, roughness: .4, metalness: .2 })); const [x, z] = at(-.2, W / 2 + 1.2); c.position.set(x, G + YR / 2, z); c.castShadow = true; grp.add(c); }
  } // 캐널시티 쪽 끝은 비즈니스센터빌·워싱턴호텔 사이 곡면 유리 출입구(buildCanalBizHotel)로 들어간다
}
// ------------------------------------------------------------ 福岡大名ガーデンシティ
function buildDaimyoGC() {
  // 福岡大名ガーデンシティ 세트 — 탑(동쪽동·서쪽동) + 저층부 + 앞마당 + FDGC テラス(녹화 벽 건물) + 옛 大名小学校 南校舎
  //  평면: PLATEAU 福岡市 2024 (탑 bldg_8d08ab26 = 엇갈린 두 직사각형 / テラス bldg_ab641dae 47m + 연결동 bldg_02a798d1 24.7m / 南校舎 bldg_13653bee 13.8m, 계단탑 16.7m, 북쪽 처마 9.7m)
  //  저층부·공원·무대 외곽: OSM 1244587801 · 1304624887 · 1423623646 (기존 값)
  //  형태·재질: 사용자 제공 사진 15장(공원에서 본 남쪽 정면, 남쪽 상공 야경, 북동쪽 해질녘, 明治通り 동쪽에서, 공원·テラス·南校舎 근경) + Commons 'the S side / SE side of FDGC Tower', 'low-angle shot of the NE side'
  //   · 탑: 두 동 모두 아래 몸통(유리) → 물러난 어두운 띠(금빛 조명) → 세로 핀이 달린 호텔 상자. 동쪽동 몸통은 서쪽 모서리가 아래로 갈수록 동쪽으로 물러나(공원 쪽 약 14m) 두 동 사이에 아래가 넓은 삼각형 틈이 생기고, 틈 안에 어두운 발코니 층이 보임
  //   · 저층부: 가운데 통로(明治通り ↔ 공원, 2층 높이·주황 목재 천장)로 갈라진 두 날개, 공원 쪽 흰 테라스 3단 + 식재, 서쪽 날개 1층 흰 차양
  //   · テラス: 아래 4개층 흰 테라스 / 가운데 3개층 벽면 녹화(흰 세로줄 2개로 3칸) / 위 6개층 발코니. 탑 쪽 연결동은 밝은 회색 판벽 + 타공 금속 계단탑 + 대형 화면
  //   · 南校舎: 3층 크림색, 세로로 긴 창 2개씩, 2층 높이에 검은 철제 발코니 + 늘어진 식재, 지붕 위 계단탑 3개
  //  사진 비율로 잡은 값: 몸통 꼭대기 80m·띠 2.6m·상자 꼭대기(서 104.5 / 동 107.2: PLATEAU 최고 107.2m), 틈 깊이(남 14m, 북 5m·높이 45m까지), テラス 층 구분(17.8 / 28.4m)
  const G = groundY, grp = new THREE.Group(); grp.name = 'DaimyoGC'; scene.add(grp);
  const std = (c, r = .7, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const decal = (c, r, o = {}) => std(c, r, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const add = (g, mat) => { const m = g.mesh(mat); if (m) grp.add(m); return m; };
  const unit = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const mv = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s], P3 = (p, y) => [p[0], G + y, p[1]];
  const cen = P => [P.reduce((a, p) => a + p[0], 0) / P.length, P.reduce((a, p) => a + p[1], 0) / P.length];
  const outN = (a, b, c) => { const t = unit(a, b); let n = [t[1], -t[0]]; const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if ((m[0] - c[0]) * n[0] + (m[1] - c[1]) * n[1] < 0) n = [-n[0], -n[1]]; return n; };
  const clamp01 = t => Math.max(0, Math.min(1, t));
  // ───────── 탑
  const YP = 16.5, YS = 80, YB = 82.6, YTW = 104.5, YTE = 107.2, NF = 15, FH = (YS - YP) / NF;
  const PW = [[1093.9, -186.9], [1131.9, -197.5], [1119.0, -243.6], [1084.8, -234.0]]; // 서쪽동(공원 쪽으로 나옴)
  const PE = [[1066.8, -171.4], [1095.9, -179.5], [1087.1, -225.6], [1054.1, -216.4]]; // 동쪽동(明治通り 쪽으로 나옴): 0 북동 · 1 북서 · 2 남서 · 3 남동
  const glassSk = { glass: 0x5d82bd, wall: 0x7d8a96, mull: 0x9aa7b3, spand: .18, head: .08, pitch: 1.5, mullW: .06, mullD: .08, recess: .04, lit: .25, glow: 0xfff3dc, hbar: true };
  const bandSk = { glass: 0x14181c, wall: 0x14181c, mull: 0x14181c, spand: .1, pitch: 3, mullW: .2, mullD: .1, recess: .05, lit: .95, glow: 0xffc98a };
  const boxSk = { glass: 0x6c8cc4, wall: 0x7f8b99, mull: 0xa7adb6, spand: .2, head: .06, pitch: 1.6, mullW: .09, mullD: .32, recess: .04, lit: .45, glow: 0xffe4b8, hbar: true };
  const eS = unit(PE[2], PE[3]), eN = unit(PE[1], PE[0]), cE = cen(PE), nS = outN(PE[2], PE[3], cE), nNo = outN(PE[0], PE[1], cE);
  const dS = y => 14 * clamp01((YS - y) / (YS - YP)), dN = y => 5 * clamp01((45 - y) / (45 - YP));
  { const vols = []; for (let i = 0; i < NF; i++) { const y0 = YP + i * FH, ym = y0 + FH / 2; vols.push({ poly: [PE[0], mv(PE[1], eN, dN(ym)), mv(PE[2], eS, dS(ym)), PE[3]], y0, y1: y0 + FH, parapet: 0, blank: [1], floors: [{ h: FH }], skin: glassSk, seed: 152 + i }); }
    vols.push({ poly: kgOffsetPoly(PE, -1.5), y0: YS, y1: YB, parapet: 0, floors: [{ h: YB - YS }], skin: bandSk, seed: 171 });
    vols.push({ poly: kgOffsetPoly(PE, .8), y0: YB, y1: YTE, parapet: 1.6, parapetCol: 0x6c8cc4, floors: Array.from({ length: 6 }, () => ({ h: (YTE - YB) / 6 })), skin: boxSk, seed: 172 });
    buildFacadeBldg({ name: 'DGC_TowerE', vols }); }
  { const fl = Array.from({ length: NF }, () => ({ h: FH }));
    buildFacadeBldg({ name: 'DGC_TowerW', vols: [{ poly: PW, y0: YP, y1: YS, parapet: 0, floors: fl, skin: glassSk, seed: 151 },
      { poly: kgOffsetPoly(PW, -1.5), y0: YS, y1: YB, parapet: 0, floors: [{ h: YB - YS }], skin: bandSk, seed: 173 },
      { poly: kgOffsetPoly(PW, .8), y0: YB, y1: YTW, parapet: 1.6, parapetCol: 0x6c8cc4, floors: Array.from({ length: 6 }, () => ({ h: (YTW - YB) / 6 })), skin: boxSk, seed: 174 }] }); }
  { // 동쪽동의 기운 면(틈을 향한 서쪽 면)과 모서리 테두리, 상자 밑면
    const inc = tbGeo(), trim = tbGeo(), sof = tbGeo(), K = 30;
    for (let k = 0; k < K; k++) { const ya = YP + (YS - YP) * k / K, yb = YP + (YS - YP) * (k + 1) / K;
      inc.quad(P3(mv(PE[2], eS, dS(ya) - .55), ya), P3(mv(PE[1], eN, dN(ya) - .55), ya), P3(mv(PE[1], eN, dN(yb) - .55), yb), P3(mv(PE[2], eS, dS(yb) - .55), yb)); }
    const strip = (base, e, n, d, y0, y1) => trim.quad(P3(mv(mv(base, e, d(y0) - .7), n, .3), y0), P3(mv(mv(base, e, d(y0) + .7), n, .3), y0), P3(mv(mv(base, e, d(y1) + .7), n, .3), y1), P3(mv(mv(base, e, d(y1) - .7), n, .3), y1));
    strip(PE[2], eS, nS, dS, YP, YS); strip(PE[1], eN, nNo, dN, YP, 45);
    for (const [P, yt] of [[PE, YB], [PW, YB]]) { const O = kgOffsetPoly(P, .8), I = kgOffsetPoly(P, -1.5); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; sof.quad(P3(O[i], yt - .02), P3(O[j], yt - .02), P3(I[j], yt - .02), P3(I[i], yt - .02)); } }
    add(inc, night(std(0x4c6ea6, .12, { metalness: .55, emissive: 0xfff0d6, emissiveIntensity: 0 }))); add(trim, std(0xc6cdd4, .4, { metalness: .5 })); add(sof, std(0x2a2f34, .6)); }
  { // 틈 안쪽: 어두운 발코니 층(두 동이 맞닿는 자리)
    const A = mv(PE[2], eS, -1.5), Bn = mv(PE[1], eN, -1.5), inS = [-nS[0], -nS[1]], inN = [-nNo[0], -nNo[1]];
    const core = [mv(A, inS, 3), mv(mv(PE[2], eS, 15), inS, 3), mv(mv(PE[1], eN, 6.5), inN, 3), mv(Bn, inN, 3)];
    buildFacadeBldg({ name: 'DGC_Core', vols: [{ poly: core, y0: YP, y1: YS, parapet: 0, floors: Array.from({ length: NF }, () => ({ h: FH })), skin: { glass: 0x1b232a, wall: 0x20252a, mull: 0x14181b, spand: 1.1, head: .4, pitch: 3, recess: .3, lit: .7, glow: 0xffd9a0 }, seed: 153 }] });
    const slab = tbGeo(); for (let i = 1; i < NF; i++) { const y = YP + i * FH, ls = dS(y) + 1.2; if (ls > 2.2) { const c = mv(mv(PE[2], eS, ls / 2 - 1.5), inS, 1.7); slab.box(c[0], c[1], G + y - .28, G + y, eS, ls / 2, 1.3); }
      const ln = dN(y) + 1.2; if (ln > 2.2) { const c = mv(mv(PE[1], eN, ln / 2 - 1.5), inN, 1.7); slab.box(c[0], c[1], G + y - .28, G + y, eN, ln / 2, 1.3); } }
    add(slab, std(0x596067, .7)); }
  { // 호텔 간판(동쪽동 상자의 동쪽 면 북쪽 끝 위)
    const a = PE[3], b = PE[0], n = outN(a, b, cE), p = mv([a[0] + (b[0] - a[0]) * .72, a[1] + (b[1] - a[1]) * .72], n, 1.45);
    try { ntText('THE RITZ-CARLTON', '#f4f0e4', 1.5, p[0], YTE - 1.6, p[1], n[0], n[1], { font: 'Georgia,"Times New Roman",serif', w: 600 }); } catch (e) {} }
  // ───────── 저층부(1~3층, 16.5m): 가운데 통로로 갈라진 두 날개
  const WE = [[1066.6, -176.5], [1052.5, -226.9], [1072.2, -232.4], [1079.1, -234.3], [1088.6, -182.6]], WW = [[1097.4, -185.0], [1087.9, -236.7], [1120.5, -245.7], [1134.5, -195.2]];
  const podSk = { glass: 0x6d7a82, wall: 0x3f4347, mull: 0x2c2f32, spand: .6, head: .8, pitch: 2.1, recess: .4, lit: .8, glow: 0xffe2b8, minLen: 2 }, podFl = [{ h: 6.0, kind: 'shop' }, { h: 5.2 }, { h: 5.3 }];
  buildFacadeBldg({ name: 'DGC_PodiumE', vols: [{ poly: WE, y0: 0, y1: YP, parapet: 0, floors: podFl, skin: podSk, seed: 141 }] });
  buildFacadeBldg({ name: 'DGC_PodiumW', vols: [{ poly: WW, y0: 0, y1: YP, parapet: 0, floors: podFl, skin: podSk, seed: 142 }] });
  { const pw = unit(WE[3], WW[1]), br = [mv(WE[3], pw, -.3), mv(WW[1], pw, .3), mv(WW[0], pw, .3), mv(WE[4], pw, -.3)];
    buildFacadeBldg({ name: 'DGC_Bridge', vols: [{ poly: br, y0: 10.6, y1: YP, parapet: 0, blank: [1, 3], floors: [{ h: YP - 10.6 }], skin: { ...podSk, spand: .9, head: .5 }, seed: 143 }] });
    const sf = tbGeo(); sf.quad(P3(br[0], 10.58), P3(br[1], 10.58), P3(br[2], 10.58), P3(br[3], 10.58)); add(sf, night(std(0xc98a3e, .6, { emissive: 0xff9a3c, emissiveIntensity: 0 }))); }
  { // 공원 쪽 흰 테라스 3단 + 화분대, 서쪽 날개 1층 흰 차양
    const white = tbGeo(), plant = tbGeo(), awn = tbGeo();
    for (const [a, b, W] of [[WE[1], WE[3], WE], [WW[1], WW[2], WW]]) { const t = unit(a, b), n = outN(a, b, cen(W)), L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      for (const [y, dep] of [[6.0, 3.4], [11.2, 2.8], [16.5, 2.2]]) { const c = mv(m, n, dep / 2 - .3); white.box(c[0], c[1], G + y - .5, G + y, t, L / 2 + .4, dep / 2); const q = mv(m, n, dep - .65); plant.box(q[0], q[1], G + y, G + y + .55, t, L / 2 + .1, .3); }
      if (W === WW) for (let k = 0; k < 4; k++) { const c = mv(mv(a, t, 4.5 + k * 7.6), n, 1.5); awn.box(c[0], c[1], G + 3.0, G + 3.1, t, 3.3, 1.5); } }
    add(white, std(0xeeece6, .6)); add(plant, std(0x5d7c3a, 1)); add(awn, std(0xf4f2ec, .7)); }
  // ───────── FDGC テラス(서쪽 끝): 47m 건물 + 탑과 잇는 24.7m 연결동
  { const T = [[1112.5, -282], [1124, -285], [1126.5, -273.5], [1130, -274.5], [1134, -259], [1119, -255.5]], Y1 = 17.8, Y2 = 28.4, Y3 = 47;
    buildFacadeBldg({ name: 'DGC_Terrace', vols: [
      { poly: T, y0: 0, y1: Y1, parapet: 0, floors: [{ h: 5.0, kind: 'shop' }, { h: 4.27 }, { h: 4.27 }, { h: 4.26 }], skin: { glass: 0x55626a, wall: 0xe9e7e1, mull: 0x34383b, spand: .55, head: .3, pitch: 2.4, recess: .5, lit: .7, glow: 0xffe2b8, minLen: 2 }, seed: 161 },
      { poly: T, y0: Y1, y1: Y2, parapet: 0, floors: Array.from({ length: 3 }, () => ({ h: (Y2 - Y1) / 3 })), skin: { glass: 0x4c575e, wall: 0x9a9f9b, mull: 0x34383b, spand: .9, pitch: 2.4, recess: .2, lit: .3 }, seed: 162 },
      { poly: T, y0: Y2, y1: Y3, parapet: .7, floors: Array.from({ length: 6 }, () => ({ h: (Y3 - Y2) / 6 })), skin: { glass: 0x566772, wall: 0xdedcd6, mull: 0x8d9295, spand: .42, head: .1, pitch: 1.3, mullW: .05, recess: .5, lit: .45, glow: 0xffe9c8 }, seed: 163 }] });
    const a = T[5], b = T[0], t = unit(a, b), n = outN(a, b, cen(T)), L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const green = tbGeo(), white = tbGeo(), plant = tbGeo();
    { const c = mv(m, n, .12); green.box(c[0], c[1], G + Y1 + .3, G + Y2 - .2, t, L / 2 - .6, .12); } // 벽면 녹화(동쪽 면 = 공원 쪽)
    for (const f of [1 / 3, 2 / 3]) { const c = mv(mv(a, t, L * f), n, .3); white.box(c[0], c[1], G + Y1, G + Y3, t, .22, .3); } // 흰 세로줄 2개
    for (const y of [Y1, Y2]) { const c = mv(m, n, .35); white.box(c[0], c[1], G + y - .22, G + y + .08, t, L / 2, .35); }
    for (const [y, dep] of [[5.0, 2.6], [9.27, 2.2], [13.54, 1.8]]) { const c = mv(m, n, dep / 2 - .2); white.box(c[0], c[1], G + y - .4, G + y, t, L / 2 + .3, dep / 2); const q = mv(m, n, dep - .55); plant.box(q[0], q[1], G + y, G + y + .5, t, L / 2, .28); } // 아래층 흰 테라스 + 식재
    for (let i = 0; i < 6; i++) { const y = Y2 + (i + 1) * (Y3 - Y2) / 6, c = mv(m, n, .7); white.box(c[0], c[1], G + y - .2, G + y, t, L / 2 + .1, .7); } // 위층 발코니 바닥
    add(green, std(0x4a7a33, 1)); add(white, std(0xf0eee8, .6)); add(plant, std(0x5d7c3a, 1));
    // 연결동: 밝은 회색 판벽 + 타공 금속 계단탑 + 대형 화면(영상 화면이라 단색 발광으로 둠)
    const Cn = [[1119, -254], [1135.5, -258.5], [1141.5, -236.5], [1124.5, -232]];
    buildFacadeBldg({ name: 'DGC_Link', vols: [{ poly: Cn, y0: 0, y1: 24.7, parapet: .5, floors: [{ h: 4.7, kind: 'shop' }].concat(Array.from({ length: 5 }, () => ({ h: 4.0 }))), skin: { glass: 0x55626a, wall: 0xc9cbc8, mull: 0xa9acaa, spand: 1.5, pitch: 4, recess: .15, lit: .3, punched: true, ww: 1.4, wh: 1.2, sill: 1.4, minLen: 3 }, seed: 164 }] });
    const a2 = Cn[3], b2 = Cn[0], t2 = unit(a2, b2), n2 = outN(a2, b2, cen(Cn)), st = tbGeo(), scr = tbGeo();
    { const c = mv(mv(a2, t2, 15.5), n2, 2.0); st.box(c[0], c[1], G, G + 22, t2, 3.0, 2.0); const s = mv(mv(a2, t2, 10.2), n2, .9); scr.box(s[0], s[1], G + 9.5, G + 18.5, t2, 2.2, .9); }
    add(st, std(0x4a4f53, .5, { metalness: .5 })); add(scr, std(0x1b2a44, .3, { emissive: 0x4f86d6, emissiveIntensity: .55 })); }
  // ───────── 옛 大名小学校 南校舎(공원 남쪽): 3층 크림색 + 2층 높이 검은 철제 발코니
  { const S = [[1034.5, -262.5], [1118.5, -286.2], [1115.5, -296.7], [1031.5, -273.0]], H = 13.8, sk = { glass: 0x4f5b63, wall: 0xd8d2c3, mull: 0xe6e1d4, spand: .5, pitch: 2.1, recess: .22, lit: .35, glow: 0xffe9c8, punched: true, ww: 1.25, wh: 2.3, sill: 1.0, minLen: 3 };
    const vols = [{ poly: S, y0: 0, y1: H, parapet: .7, floors: [{ h: 4.6 }, { h: 4.6 }, { h: 4.6 }], skin: sk, seed: 181 }];
    for (const Q of [[[1073, -277], [1080.5, -279], [1078.5, -286.5], [1071, -284.5]], [[1034, -265], [1039, -266.5], [1036.5, -274.5], [1031.5, -273]], [[1114.5, -289.5], [1118.5, -290.5], [1116, -298], [1112, -296.5]]]) vols.push({ poly: kgOffsetPoly(Q, -.3), y0: H + .7, y1: 16.7, parapet: .3, floors: [{ h: 16.7 - H - .7, kind: 'solid' }], skin: sk, seed: 182 });
    buildFacadeBldg({ name: 'DGC_School', vols });
    const a = S[0], b = S[1], t = unit(a, b), n = outN(a, b, cen(S)), L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], blk = tbGeo(), grn = tbGeo(), col = tbGeo();
    { const c = mv(m, n, 1.2); blk.box(c[0], c[1], G + 4.3, G + 4.62, t, L / 2 - 1, 1.2); const r = mv(m, n, 2.36); blk.box(r[0], r[1], G + 4.62, G + 5.72, t, L / 2 - 1, .04); const g = mv(m, n, 2.1); grn.box(g[0], g[1], G + 3.75, G + 4.95, t, L / 2 - 1.5, .22); }
    for (let d = 3; d < L - 2; d += 8.4) { const p = mv(mv(a, t, d), n, 2.3); blk.box(p[0], p[1], G, G + 4.3, t, .09, .09); }
    for (let d = 2.1; d < L - 1; d += 4.2) { const p = mv(mv(a, t, d), n, .18); col.box(p[0], p[1], G, G + 4.3, t, .32, .2); } // 1층 기둥
    add(blk, std(0x1d1f21, .5, { metalness: .4 })); add(grn, std(0x557a36, 1)); add(col, std(0xcfc9ba, .8)); }
  // ───────── 앞마당: 돌판 포장 + 모서리가 둥근 인조잔디 + 연못·바위 + 나무 벤치 화분 + 무대(벽면 녹화)
  const PARK = [[1120.4, -247.3], [1040.3, -224.6], [1034.5, -243.9], [1046.5, -247.5], [1042.2, -264.1], [1110.1, -283.4]];
  const stoneP = std(0xa59f94, .85, { map: kgTex('kgPave') }), turf = std(0x4a8c33, .95);
  kgFlat(grp, PARK, stoneP, .07, 2.6);
  { const TURF = ncbRoundPoly([[1109.0, -251.2], [1058.0, -236.6], [1053.0, -256.6], [1104.0, -271.2]], 9, 8).map(p => [p[0], p[1]]); kgFlat(grp, TURF, turf, .12, 4);
    const curb = tbGeo(); for (let i = 0; i < TURF.length; i++) { const a = TURF[i], b = TURF[(i + 1) % TURF.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < .05) continue; curb.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, G + .02, G + .15, unit(a, b), L / 2, .1); } add(curb, std(0x8d8a84, .8)); }
  { const cx = 1050.5, cz = -255.5, wg = new THREE.CircleGeometry(4.6, 28); wg.rotateX(-Math.PI / 2); wg.scale(1.3, 1, .8); const w = new THREE.Mesh(wg, std(0x3e5560, .05, { metalness: .5 })); w.position.set(cx, G + .1, cz); grp.add(w);
    const rock = std(0x9c958a, .95), R = rng(4); for (let k = 0; k < 18; k++) { const a = k / 18 * Math.PI * 2, r = new THREE.Mesh(new THREE.DodecahedronGeometry(.55 + R() * .5, 0), rock); r.position.set(cx + Math.cos(a) * 6.0 * (.95 + R() * .1), G + .3, cz + Math.sin(a) * 3.7 * (.95 + R() * .1)); r.scale.set(1.3, .7, 1); r.rotation.set(R(), R() * 3, R()); r.castShadow = true; grp.add(r); } }
  { const wood = std(0x9a7650, .8), hedge = std(0x4f7434, 1); for (const [x, z] of [[1064.5, -262.6], [1078.5, -266.6], [1096.0, -271.6]]) { const o = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, .45, 6), wood); o.position.set(x, G + .3, z); o.castShadow = o.receiveShadow = true; grp.add(o); const h = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, .5, 6), hedge); h.position.set(x, G + .78, z); grp.add(h); addCollider(x, z, 2.2); } }
  { const SP = [[1029.6, -258.6], [1032.4, -259.4], [1041.1, -261.9], [1045.0, -248.3], [1033.5, -245.0]];
    buildFacadeBldg({ name: 'DGC_Stage', vols: [{ poly: SP, y0: 0, y1: 5.2, parapet: .3, floors: [{ h: 5.2, kind: 'shop' }], skin: { glass: 0x3b4044, wall: 0x2f4a26, mull: 0x22262a, spand: .4, head: 1.4, pitch: 1.6, recess: .3, lit: .6, glow: 0xffe2b8 }, seed: 154 }] });
    cceWallBand(grp, kgOffsetPoly(SP, .12), 3.8, 5.5, JP_TEX.cceGreenM || (JP_TEX.cceGreenM = new THREE.MeshStandardMaterial(JP_TEX.cceGreen ? { map: JP_TEX.cceGreen, roughness: 1, side: THREE.DoubleSide } : { color: 0x35502a, roughness: 1, side: THREE.DoubleSide })), 3, 3); }
}
function DGC_TREE_LIST() { const t = []; const edge = [[1040.3, -224.6], [1034.5, -243.9], [1046.5, -247.5], [1042.2, -264.1], [1110.1, -283.4], [1120.4, -247.3]];
  for (let i = 0; i < edge.length - 1; i++) { const a = edge[i], b = edge[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let s = 3; s < L - 2; s += 7) { const nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L, px = a[0] + (b[0] - a[0]) * s / L, pz = a[1] + (b[1] - a[1]) * s / L; const sg = kgInPoly(px + nx * 2.6, pz + nz * 2.6, [[1120.4, -247.3], [1040.3, -224.6], [1034.5, -243.9], [1046.5, -247.5], [1042.2, -264.1], [1110.1, -283.4]]) ? 1 : -1; t.push([px + nx * 2.6 * sg, pz + nz * 2.6 * sg, 3.0]); } }
  return t; }
// ------------------------------------------------------------ ミーナ天神 (天神4-3-8, 8F, 舊 ノース天神) — 사진: Commons 'Mina Tenjin the view from Tenjin Hashiguchi Intersection … 20240916', '20260910 Mina Tenjin'
//  외곽: OSM 261667489 (남서 모서리 = 天神橋口 교차로 쪽 둥근 모서리, 반경은 사진에서 약 14m로 판독) / 높이: PLATEAU bldg_b9120b17 30.8m
//  외관: 1·2층 녹색 프레임 유리 + 흰 허리판, 3층 이상 베이지 세로 골(플루팅) 패널, 맨 윗층 작은 정사각 창 띠, 모서리 가운데 아치형 세로 유리창, 남쪽 면 동쪽 끝 원통형 유리 계단탑,
//   渡辺通り 쪽 북쪽 날개는 한 단 낮음(높이는 사진 비례로 약 22m 추정), 'mina' 입구 간판, 남쪽 면 브랜드 판(사진에서 읽힌 UNIQLO·GU·LoFt·adidas·Seria만)
// ── 祇園町西交差点 横断歩道橋 (OSM way 187037494, PLATEAU bldg_ecd93320 = 다리를 땅까지 채운 상자로 잘못 표현 → 숨기고 교체)
// 사진(위키미디어 커먼즈 'Gionmachi-nishi INT Pedestrian Bridge' 2023·2024): 지붕 덮인 보도교, 회색 판넬 난간 + 유리, 세로 핀, 하늘색 곡면 지붕, 원기둥 교각
function buildGionBridge() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'GionBridge'; scene.add(grp);
  const OSM = [[-376.6, -46.8], [-377.6, -35.5], [-378.1, -31.2], [-361.9, -9.0], [-363.8, 20.8], [-366.8, 66.7], [-366.4, 71.9], [-365.9, 73.6]];
  const curve = new THREE.CatmullRomCurve3(OSM.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal', .5);
  const N = 64, pts = curve.getSpacedPoints(N), len = curve.getLength();
  const tan = i => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N, i + 1)], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  // 치수(사진 비례로 추정): 폭 5.0m, 바닥판 하단 5.4m, 바닥 6.1m, 판넬 난간 ~7.2m, 유리 ~9.0m, 지붕 끝 9.3m, 지붕 꼭대기 9.9m
  const W = 2.5, Y0 = 5.4, Y1 = 6.1, YP = 7.2, YG = 9.0, YR = 9.3, YC = 9.9;
  const panelT = kgTex('gionPanel', (g, w, h) => { g.fillStyle = '#d9dcdd'; g.fillRect(0, 0, w, h); g.fillStyle = '#b9bdbf'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); g.fillStyle = '#eef0f0'; g.fillRect(0, 0, w, 10); g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, h - 8, w, 8); }, 256, 128);
  const roofT = kgTex('gionRoof', (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#b9d0de'); gr.addColorStop(1, '#9fbacb'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.35)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); }, 256, 64);
  const mPanel = new THREE.MeshStandardMaterial({ map: panelT, roughness: .6, metalness: .1, side: THREE.DoubleSide });
  const mDeck = new THREE.MeshStandardMaterial({ color: 0xcfd2d3, roughness: .75, side: THREE.DoubleSide });
  const mGlass = new THREE.MeshStandardMaterial({ color: 0x9fb4bd, roughness: .08, metalness: .3, transparent: true, opacity: .38, side: THREE.DoubleSide, depthWrite: false });
  const mRoof = new THREE.MeshStandardMaterial({ map: roofT, roughness: .45, metalness: .2, side: THREE.DoubleSide });
  const mFin = new THREE.MeshStandardMaterial({ color: 0xc4c8ca, roughness: .5, metalness: .25 });
  const mCol = new THREE.MeshStandardMaterial({ color: 0xbfc2c2, roughness: .8 });
  // 단면 위의 한 점(옆으로 s, 높이 y)을 i번째 샘플에서 월드 좌표로
  const P = (i, s, y) => { const [tx, tz] = tan(i), nx = tz, nz = -tx; return [pts[i].x + nx * s, y, pts[i].z + nz * s]; };
  const ribbon = (sec, mat, uS = 3, vS = 1) => { const pos = [], uv = []; let acc = 0;
    for (let i = 0; i < N; i++) { const l = pts[i].distanceTo(pts[i + 1]);
      for (let k = 0; k + 1 < sec.length; k++) { const [s0, y0] = sec[k], [s1, y1] = sec[k + 1]; const a = P(i, s0, y0), b = P(i + 1, s0, y0), c = P(i + 1, s1, y1), d = P(i, s1, y1);
        pos.push(...a, ...b, ...c, ...a, ...c, ...d); const u0 = acc / uS, u1 = (acc + l) / uS, v0 = k / (sec.length - 1) * vS, v1 = (k + 1) / (sec.length - 1) * vS; uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); }
      acc += l; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.position.y = G; m.castShadow = m.receiveShadow = true; grp.add(m); return m; };
  ribbon([[-W, Y1], [W, Y1]], mDeck, 4);                       // 바닥 윗면
  const soffT = kgTex('gionSoffit', (g, w, h) => { g.fillStyle = '#c3c7c8'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) { g.fillStyle = '#9ea4a6'; g.fillRect(0, y, w, 2); g.fillStyle = '#dde0e0'; g.fillRect(0, y + 2, w, 1); } }, 64, 128);
  ribbon([[-W - .1, Y0], [W + .1, Y0]], new THREE.MeshStandardMaterial({ map: soffT, roughness: .6, metalness: .2, side: THREE.DoubleSide }), 4); // 바닥판 아랫면: 길이 방향 리브(스트리트뷰 2024.12)
  ribbon([[-W - .1, Y0], [-W - .1, YP]], mPanel, 1.5);         // 바깥 판넬(좌)
  ribbon([[W + .1, Y0], [W + .1, YP]], mPanel, 1.5);           // 바깥 판넬(우)
  ribbon([[-W, YP], [-W, YG]], mGlass, 3); ribbon([[W, YP], [W, YG]], mGlass, 3); // 유리
  ribbon([[-W - .45, YR], [-W * .5, YC - .15], [0, YC], [W * .5, YC - .15], [W + .45, YR]], mRoof, 3); // 곡면 지붕(처마 내밀기 .45m)
  // 세로 핀(약 3m 간격) — InstancedMesh 한 번에
  const fins = []; for (let d = 1.5; d < len - 1; d += 3) { const t = d / len, i = Math.min(N - 1, Math.round(t * N)); fins.push(i, -1, i, 1); }
  const fg = new THREE.BoxGeometry(.12, YR - YP + .2, .25); const fm = new THREE.InstancedMesh(fg, mFin, fins.length / 2); const Mx = new THREE.Matrix4(), Q = new THREE.Quaternion(), Ys = new THREE.Vector3(0, 1, 0), S1 = new THREE.Vector3(1, 1, 1);
  for (let k = 0; k < fins.length; k += 2) { const i = fins[k], sd = fins[k + 1], [tx, tz] = tan(i), p = P(i, sd * (W + .05), G + (YP + YR) / 2); Q.setFromAxisAngle(Ys, Math.atan2(tx, tz)); Mx.compose(new THREE.Vector3(...p), Q, S1); fm.setMatrixAt(k / 2, Mx); }
  fm.castShadow = true; grp.add(fm);
  // 원기둥 교각(사진: 지름 약 1.1m, 하나씩) — 양 끝 제외하고 약 22m 간격
  const cg = new THREE.CylinderGeometry(.55, .55, Y0, 16); for (let d0 = 14; d0 < len - 6; d0 += 22) { const d = [0, 2, -2, 4, -4, 6, -6, 8, -8].map(o => d0 + o).find(dd => dd > 2 && dd < len - 2 && cwD(pts[Math.round(dd / len * N)].x, pts[Math.round(dd / len * N)].z).d > .5); if (d === undefined) continue; /* 교각이 차도 위에 서지 않게 가까운 보도 쪽으로 옮김 */ const i = Math.round(d / len * N), c = new THREE.Mesh(cg, mCol); c.position.set(pts[i].x, G + Y0 / 2, pts[i].z); c.castShadow = true; grp.add(c); }
}
// ── 텐진 남쪽: 솔라리아 터미널(福岡三越) · 솔라리아 플라자 · 파르코 신관 — PLATEAU 상자 대신 사진 기반 모델
// 외곽: OSM way 32079211 / 207839944 / 314746230, 높이: PLATEAU 실측(지붕 꼭짓점), 외관: 위키미디어 커먼즈 사진
//  'Solaria Terminal Bldg the NW view from Watanabe-dōri 4-chōme INT'(2024), 'Fukuoka Mitsukoshi and Solaria Terminal Building'(2017), 'Solaria Terminal Bldg the center of the W side'(2023)
//  'Solaria Plaza the view from Kego Park'(2023), 'Solaria Plaza the SW side from Kego Park'(2023), 'Fukuoka-eki Dōri the skyways of Fukuoka Parco above the street'(2023)
// ════ 天神 西쪽: レソラ天神(アーバンネット天神ビル, ルイ・ヴィトン 福岡店) + 岩田屋 本館
//   レソラ天神: OSM w621936743, PLATEAU bldg_63f916cc 50.2m(2024 모델은 짙은 유리로 덮인 상태), 지하1·지상9층(天神経済新聞 2011), 1·2층 ルイ・ヴィトン(파사드 青木淳)
//     스트리트뷰 2020.3·2023.3·2024.12: 1~2층 LV 무늬 유리(북동 모서리 감쌈) + 큰 LV 모노그램 + 'LOUIS VUITTON' 판, 북면 모서리 나무 문틀,
//     그 위 베이지 가로 리브 띠, 3~9층 회베이지 큰 판넬 + 좁은 세로창 쌍, 맨 위 2개 층 짙은 유리 격자
//   岩田屋 本館: OSM w207839945, PLATEAU bldg_c2d37565 47.6m / Commons 'Iwataya Main Building 20150604'·'…Kirameki-dori Central Crossroads', 스트리트뷰 2024.12
//     → 동면 양 끝 녹색 유리 원통(분홍 화강석 머리), 큰 베이지 석판 벽(창 없음), 10.5~14.2m 분홍 화강석 처마 띠, 아래 화강석 기둥 + 쇼윈도, 꼭대기 유리 띠 + 파라펫,
//        파란 IWATAYA 글자, 왼쪽 위 금색 '岩' 판, 오른쪽 흰 세로 봉, 남쪽 국기·사기, 북면 모서리 파란 세로 '岩田屋'
function buildTenjinWest() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'TenjinWest'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const nmat = (key, w, h, draw, r = .7, m = 0) => { const t = T(key, w, h, (g, W, H) => draw(g, W, H, false)), e = T(key + 'E', w, h, (g, W, H) => draw(g, W, H, true)); return night(new THREE.MeshStandardMaterial({ map: t, emissiveMap: e, emissive: 0xffffff, emissiveIntensity: 0, roughness: r, metalness: m })); };
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const mRoof = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: .9 });
  const seg = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return { l, ux: (b[0] - a[0]) / l, uz: (b[1] - a[1]) / l }; };
  const nOf = (a, b, sg) => { const s = seg(a, b); return [s.uz * sg, -s.ux * sg]; };
  const at = (a, b, d) => { const s = seg(a, b); return [a[0] + s.ux * d, a[1] + s.uz * d]; };
  const one = (L, sg, y0, y1, m, w, off = .03) => tj3Line(grp, L, sg, y0, y1, m, sg > 0 ? -w : w, y1 - y0, off);
  const loadImg = (u, cb) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => cb(im); im.src = u; };
  const box = (w, h, d, m, x, y, z, ry) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, G + y, z); b.rotation.y = ry; b.castShadow = true; grp.add(b); return b; };

  // ════ 1) レソラ天神 ════
  { const P = [[773.1, -306.8], [754.8, -301.4], [747.0, -323.8], [733.4, -372.7], [751.7, -378.2]], sg = fkPolyOrient(P), R = P.concat([P[0]]);
    const NF = [P[0], P[1]], EF = [P[1], P[2], P[3]], NE = P[1];
    const panel = nmat('lvPanel', 256, 132, (g, w, h, em) => { // 7.2m × 3.73m(한 층): 판넬 4칸, 좁은 세로창 두 쌍
      const wins = [[.11, .19], [.215, .295], [.61, .69], [.715, .795]], y0 = h * .12, y1 = h * .86;
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); const R2 = rng(7); for (const [a, b] of wins) if (R2() < .55) { g.fillStyle = '#ffe9c8'; g.fillRect(a * w + 2, y0 + 2, (b - a) * w - 4, y1 - y0 - 4); } return; }
      g.fillStyle = '#b7ab9b'; g.fillRect(0, 0, w, h); const R2 = rng(5); for (let i = 0; i < 4; i++) { g.fillStyle = `rgba(${R2() < .5 ? '0,0,0' : '255,255,255'},${(R2() * .06).toFixed(3)})`; g.fillRect(i * w / 4, 0, w / 4, h); }
      g.fillStyle = 'rgba(70,62,52,.35)'; for (let x = 0; x < w; x += w / 4) g.fillRect(x, 0, 1.5, h); g.fillRect(0, h - 1.5, w, 1.5); g.fillRect(0, h * .5, w, 1);
      for (const [a, b] of wins) { g.fillStyle = '#4b4b48'; g.fillRect(a * w - 1, y0 - 1, (b - a) * w + 2, y1 - y0 + 2); const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, '#7f9fbd'); gr.addColorStop(.5, '#3f5873'); gr.addColorStop(1, '#2b3a4a'); g.fillStyle = gr; g.fillRect(a * w + 1, y0 + 1, (b - a) * w - 2, y1 - y0 - 2); } }, .75);
    const ribT = T('lvRib', 128, 64, (g, w, h) => { g.fillStyle = '#d2c6b2'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 8) { g.fillStyle = '#ab9f8b'; g.fillRect(x, 0, 3, h); } g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, h - 4, w, 4); });
    const lvGlass = nmat('lvGlass', 256, 256, (g, w, h, em) => { // LV 무늬 유리(가로 1.8m 판 × 2, 작은 바둑판 무늬 + 점 무늬)
      if (em) { g.fillStyle = '#2a2418'; g.fillRect(0, 0, w, h); return; }
      g.fillStyle = '#a3a8aa'; g.fillRect(0, 0, w, h); const s = 16; for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) { const k = ((x / s) + (y / s)) % 2; g.fillStyle = k ? 'rgba(255,255,255,.18)' : 'rgba(40,46,50,.16)'; g.fillRect(x, y, s, s); if (k) { g.fillStyle = 'rgba(255,255,255,.25)'; for (let i = 2; i < s; i += 4) for (let j = 2; j < s; j += 4) g.fillRect(x + i, y + j, 1.5, 1.5); } }
      const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'rgba(255,255,255,.18)'); gr.addColorStop(1, 'rgba(60,70,80,.12)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#7c8286'; g.fillRect(0, 0, 3, h); g.fillRect(w / 2, 0, 3, h); }, .2, .3);
    const shopG = nmat('lvShop', 256, 160, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe6bf'; g.fillRect(6, h * .14, w - 12, h * .84); return; } g.fillStyle = '#3b3b39'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#6f7c84'); gr.addColorStop(1, '#2f383d'); g.fillStyle = gr; g.fillRect(6, h * .14, w - 12, h * .84); g.fillStyle = '#c7bba7'; g.fillRect(0, 0, w, h * .1); for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 6, h); }, .3, .2);
    const topG = nmat('lvTop', 128, 128, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,236,205,.7)'; g.fillRect(4, 14, w - 8, h - 22); return; } g.fillStyle = '#20272c'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#53636e'); gr.addColorStop(1, '#1e262b'); g.fillStyle = gr; g.fillRect(3, 10, w - 6, h - 14); g.fillStyle = '#5d676d'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 3, h); g.fillRect(0, 0, w, 6); }, .2, .5);
    // 1~2층(0~10.2m): 북동 모서리에서 동면 28m·북면 12m가 LV 유리, 나머지는 상점 유리
    const lvE = [NE, at(P[1], P[2], 23.6)], lvE2 = [at(P[1], P[2], 23.6), at(P[2], P[3], 4.4)], lvN = [at(P[1], P[0], 12), NE];
    tj3Line(grp, [lvN[0], NE, P[2]], sg, 0, 10.2, lvGlass, 3.6, 10.2 / 2); tj3Line(grp, [P[2], at(P[2], P[3], 4.4)], sg, 0, 10.2, lvGlass, 3.6, 10.2 / 2);
    tj3Line(grp, [at(P[2], P[3], 4.4), P[3], P[4], P[0], lvN[0]], sg, 0, 10.2, shopG, 6, 5.1);
    tj3Line(grp, R, sg, 10.2, 11.6, mat(ribT, .7), 2, 1.4, .25); tj3Line(grp, R, sg, 11.6, 37.7, panel, 7.2, 3.73); tj3Line(grp, R, sg, 37.7, 45.2, topG, 1.8, 3.75, -.1);
    tj3Line(grp, R, sg, 37.4, 37.7, new THREE.MeshStandardMaterial({ color: 0x8c8780, roughness: .5, metalness: .4 }), 3, 1, .35); tj3Line(grp, R, sg, 45.2, 46.0, new THREE.MeshStandardMaterial({ color: 0x9a958d, roughness: .6, metalness: .3 }), 3, 1, .1);
    kgFlat(grp, P, mRoof, 46.0, 6); { const Q = kgOffsetPoly(P, -5), qs = fkPolyOrient(Q); tj3Line(grp, Q.concat([Q[0]]), qs, 46, 50.2, new THREE.MeshStandardMaterial({ color: 0x9d9a94, roughness: .8 }), 3, 3); kgFlat(grp, Q, mRoof, 50.2, 4); } collide(P, 0, 46);
    // 동면 북쪽의 세로 유리 홈(스트리트뷰 2024.12: 판넬면이 접혀 들어간 유리 띠)
    { const p = at(P[1], P[2], 15.5), [nx, nz] = nOf(P[1], P[2], sg), s = seg(P[1], P[2]); const gl = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 26.1), topG); gl.position.set(p[0] + nx * .06, G + 24.65, p[1] + nz * .06); gl.rotation.y = Math.atan2(nx, nz); grp.add(gl); }
    // 북면 나무 문틀(북동 모서리에서 4m)
    { const [nx, nz] = nOf(P[0], P[1], sg), c = at(P[1], P[0], 4.2), ry = Math.atan2(nx, nz), wood = mat(T('lvWood', 64, 256, (g, w, h) => { g.fillStyle = '#7a5235'; g.fillRect(0, 0, w, h); const R2 = rng(9); for (let y = 0; y < h; y += 3) { g.fillStyle = `rgba(${R2() < .5 ? '40,20,10' : '200,150,100'},.18)`; g.fillRect(0, y, w, 2); } }), .7);
      const s = seg(P[1], P[0]); for (const o of [-2.0, 2.0]) box(.7, 5.4, 1.4, wood, c[0] + s.ux * o + nx * .7, 2.7, c[1] + s.uz * o + nz * .7, ry); box(4.7, .8, 1.4, wood, c[0] + nx * .7, 5.8, c[1] + nz * .7, ry); }
    // 로고: 공식 'Louis Vuitton logo and wordmark.svg'(위 = LV 모노그램, 아래 = 글자) 잘라 씀
    loadImg('https://thumb.wikimedia.org/wikipedia/commons/thumb/7/76/Louis_Vuitton_logo_and_wordmark.svg/960px-Louis_Vuitton_logo_and_wordmark.svg.png', im => {
      const cut = (y0, y1) => { const c = document.createElement('canvas'); c.width = im.width; c.height = y1 - y0; c.getContext('2d').drawImage(im, 0, y0, im.width, y1 - y0, 0, 0, im.width, y1 - y0); return c; };
      const mono = cut(10, 940), word = cut(1036, 1158);
      const put = (src, o, a, b, d, y, off, maxW) => { const m = logo3D(src, o); if (!m) return; const w = m.userData.w || 3; if (maxW && w > maxW) m.scale.setScalar(maxW / w); const p = at(a, b, d), [nx, nz] = nOf(a, b, sg); mountLogo(m, p[0] + nx * off, G + y, p[1] + nz * off, nx, nz, grp); };
      put(mono, { h: 2.3, res: 150, tint: '#2b2a28', depth: .12 }, P[1], P[2], 4.0, 7.6, .08); put(mono, { h: 1.8, res: 150, tint: '#2b2a28', depth: .12 }, P[1], P[0], 9.5, 7.8, .08);
      put(word, { h: .32, res: 90, tint: '#e9e4d8', dayEI: .4, depth: .03 }, P[1], P[2], 10.5, 2.9, .18, 4.2); put(word, { h: .55, res: 120, tint: '#3a3936', depth: .05 }, P[1], P[2], 20.0, 8.6, .08, 6); });
    { const p = at(P[1], P[2], 10.5), [nx, nz] = nOf(P[1], P[2], sg); box(4.8, 1.0, .12, new THREE.MeshStandardMaterial({ color: 0x15233f, roughness: .4, metalness: .3 }), p[0] + nx * .1, 2.9, p[1] + nz * .1, Math.atan2(nx, nz)); } }

  // ════ 2) 岩田屋 本館 ════
  { const P = [[774.1, -287.4], [778.5, -293.4], [782.5, -295.6], [868.7, -319.0], [859.3, -353.4], [898.0, -364.0], [909.9, -339.2], [896.7, -335.2], [907.9, -306.1], [908.1, -304.5], [915.1, -305.7], [917.5, -298.5], [914.7, -295.4], [915.6, -292.6], [910.3, -290.2], [839.1, -271.1], [795.3, -259.3], [789.0, -260.0], [786.2, -258.0], [783.4, -259.4], [783.4, -261.3], [782.1, -261.7]];
    const sg = fkPolyOrient(P), R = P.concat([P[0]]), CYL = [[778.5, -290.1], [786.2, -261.1]], RC = 3.1, Y1 = 10.5, Y2 = 14.2, YW = 40.5, YG = 43.0, H = 46.2;
    const E0 = [782.1, -261.7], E1 = [774.1, -287.4]; // 동면(북→남)
    const stone = mat(T('iwStone2', 256, 256, (g, w, h) => { const R2 = rng(13); for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const v = 214 + (R2() * 4 | 0); g.fillStyle = `rgb(${v},${v - 9},${v - 26})`; g.fillRect(i * w / 2, j * h / 2, w / 2, h / 2); } for (let k = 0; k < 300; k++) { g.fillStyle = `rgba(${R2() < .5 ? '120,100,70' : '255,250,240'},.05)`; g.fillRect(R2() * w, R2() * h, 5, 2); } g.fillStyle = 'rgba(110,95,70,.4)'; g.fillRect(0, 0, w, 2); g.fillRect(0, h / 2, w, 2); g.fillRect(0, 0, 2, h); g.fillRect(w / 2, 0, 2, h); }), .7); // 2.4m × 3.6m 석판 2×2
    const granite = mat(T('iwGranite', 128, 128, (g, w, h) => { g.fillStyle = '#a86f62'; g.fillRect(0, 0, w, h); const R2 = rng(17); for (let k = 0; k < 900; k++) { g.fillStyle = ['#8c564b', '#c48c7c', '#6e4038', '#d9a898'][k & 3]; g.fillRect(R2() * w, R2() * h, 1.5, 1.5); } g.fillStyle = 'rgba(60,30,25,.35)'; g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h); }), .35, .1);
    const shop = nmat('iwShop', 256, 192, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe6bf'; g.fillRect(10, h * .12, w - 20, h * .86); return; } g.fillStyle = '#a86f62'; g.fillRect(0, 0, w, h); g.fillStyle = '#2d3236'; g.fillRect(10, h * .12, w - 20, h * .88); const gr = g.createLinearGradient(0, h * .12, 0, h); gr.addColorStop(0, 'rgba(120,140,150,.6)'); gr.addColorStop(1, 'rgba(255,236,205,.35)'); g.fillStyle = gr; g.fillRect(12, h * .14, w - 24, h * .84); g.fillStyle = '#c8cfd2'; g.fillRect(w / 2 - 2, h * .12, 4, h); }, .3, .15);
    const glassB = nmat('iwTopG', 128, 64, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,236,205,.6)'; g.fillRect(2, 8, w - 4, h - 12); return; } const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#8fb9ad'); gr.addColorStop(1, '#4f7a72'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#d5dcd8'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 3, h); g.fillRect(0, 0, w, 4); }, .15, .35);
    tj3Line(grp, R, sg, 0, Y1, shop, 6, Y1); tj3Line(grp, R, sg, Y2, YW, stone, 4.8, 7.2); tj3Line(grp, R, sg, YW, YG, glassB, 3, 2.5, -.3); tj3Line(grp, R, sg, YG, H, stone, 4.8, 7.2, .15);
    kgFlat(grp, P, mRoof, H, 8); collide(P, 0, H);
    // 처마 띠(분홍 화강석, 1.8m 내밂) — 원통 둘레는 따로
    { const O = kgOffsetPoly(P, 1.8), os = fkPolyOrient(O); tj3Line(grp, O.concat([O[0]]), os, Y1, Y2, granite, 3, 3.7); const ring = triPoly([O, P]); const top = meshFromTris(ring, granite, 3, G + Y2); grp.add(top); const bot = meshFromTris(ring, new THREE.MeshStandardMaterial({ color: 0x8e5c51, roughness: .5, side: THREE.DoubleSide }), 3, G + Y1); grp.add(bot); }
    // 분홍 화강석 기둥(처마 아래, 7.2m 간격)
    { const cols = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], s = seg(a, b), [nx, nz] = nOf(a, b, sg), n = Math.round(s.l / 7.2); if (s.l < 6) continue; for (let k = 1; k < n; k++) cols.push([a[0] + s.ux * s.l * k / n + nx * .9, a[1] + s.uz * s.l * k / n + nz * .9]); }
      const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(.55, .55, Y1, 14), granite, cols.length), M4 = new THREE.Matrix4(); cols.forEach(([x, z], k) => { M4.makeTranslation(x, G + Y1 / 2, z); im.setMatrixAt(k, M4); }); im.castShadow = true; grp.add(im); }
    // 녹색 유리 원통 2개(처마 위~꼭대기) + 화강석 머리·처마 고리
    { const cylT = T('iwCylG', 256, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#6f9f94'); gr.addColorStop(.5, '#b7d6cd'); gr.addColorStop(1, '#4f7e74'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#d9e4e0'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 5); g.fillStyle = 'rgba(40,70,64,.35)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); });
      for (const [cx, cz] of CYL) { const c = new THREE.Mesh(new THREE.CylinderGeometry(RC, RC, 44.6 - Y2, 32, 1, true), new THREE.MeshStandardMaterial({ map: cylT, roughness: .12, metalness: .35 })); c.material.map.repeat.set(3, 8); c.position.set(cx, G + (Y2 + 44.6) / 2, cz); c.castShadow = true; grp.add(c);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(RC + .2, RC + .2, 2.2, 32), granite); cap.position.set(cx, G + 45.7, cz); grp.add(cap);
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(RC + 1.8, RC + 1.8, Y2 - Y1 + .08, 32), granite); /* 처마판 윗·아랫면과 같은 높이에 겹치지 않게 4cm씩 더 */ ring.position.set(cx, G + (Y1 + Y2) / 2, cz); grp.add(ring);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(RC - .4, RC - .4, Y1, 24), shop); base.position.set(cx, G + Y1 / 2, cz); grp.add(base); } }
    // IWATAYA 글자(동면 가운데, 처마 바로 위) + 북면(きらめき通り) — 공식 'Iwataya Logo.png'
    const [enx, enz] = nOf(E0, E1, sg), eS = seg(E0, E1);
    const logo = (a, b, f, y, maxW) => { const t = () => { const L = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.iwataya; if (!L) return setTimeout(t, 800); const m = logo3D(L, { h: 1.6, dayEI: .25 }); if (!m) return; const w = m.userData.w || 6; if (w > maxW) m.scale.setScalar(maxW / w); const s = seg(a, b), [nx, nz] = nOf(a, b, sg); mountLogo(m, a[0] + s.ux * s.l * f + nx * .12, G + y, a[1] + s.uz * s.l * f + nz * .12, nx, nz, grp); }; t(); };
    logo(E0, E1, .5, 15.5, 8.6); logo([839.1, -271.1], [795.3, -259.3], .5, 15.5, 8.6);
    // 왼쪽(남쪽) 위 금색 '岩' 판
    { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#c9a466'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#6b4f22'; g.lineWidth = 6; g.strokeRect(8, 8, 112, 112); g.fillStyle = '#4a3516'; g.font = `700 86px ${CC_JP_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('岩', 64, 70); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
      const pm = new THREE.MeshStandardMaterial({ color: 0xc9a466, metalness: .5, roughness: .4 }); box(1.4, 1.4, .15, [pm, pm, pm, pm, new THREE.MeshStandardMaterial({ map: tx, metalness: .4, roughness: .45 }), pm], E0[0] + eS.ux * eS.l * .86 + enx * .1, 36.5, E0[1] + eS.uz * eS.l * .86 + enz * .1, Math.atan2(enx, enz)); }
    // 흰 세로 봉 4개(동면 북쪽)
    for (const f of [.12, .2, .28, .36]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, 30, 6), new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: .4, metalness: .3 })); r.position.set(E0[0] + eS.ux * eS.l * f + enx * .9, G + 29.5, E0[1] + eS.uz * eS.l * f + enz * .9); grp.add(r); }
    // 북면 모서리 파란 세로 '岩田屋'
    { const a = [795.3, -259.3], b = [839.1, -271.1], s = seg(a, b), [nx, nz] = nOf([839.1, -271.1], [795.3, -259.3], sg), c = document.createElement('canvas'); c.width = 128; c.height = 640; const g = c.getContext('2d'); g.fillStyle = '#1f3f8f'; g.fillRect(0, 0, 128, 640); g.fillStyle = '#fff'; g.font = `700 104px ${CC_JP_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; ['岩', '田', '屋'].forEach((ch, i) => g.fillText(ch, 64, 120 + i * 170)); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
      const bm = new THREE.MeshStandardMaterial({ color: 0x1f3f8f }); box(1.5, 7.5, .3, [bm, bm, bm, bm, new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: .12 }), bm], a[0] + s.ux * 6.5 + nx * .3, 22, a[1] + s.uz * 6.5 + nz * .3, Math.atan2(nx, nz)); }
    // 남쪽 앞 국기·사기(깃대 3개) + 화단 2개 + 계단 3단(스트리트뷰 2024.12)
    { const fm = new THREE.MeshStandardMaterial({ color: 0xdedede, metalness: .6, roughness: .35 }), base = at(E0, E1, eS.l * .9);
      const flag = (draw) => { const c = document.createElement('canvas'); c.width = 192; c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#fafafa'; g.fillRect(0, 0, 192, 128); draw(g); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: tx, side: THREE.DoubleSide, roughness: .8 }); };
      const jp = flag(g => { g.fillStyle = '#bc002d'; g.beginPath(); g.arc(96, 64, 38, 0, 7); g.fill(); }), iw = flag(g => { const L = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.iwataya; if (L) { const k = Math.min(160 / L.width, 60 / L.height); g.drawImage(L, 96 - L.width * k / 2, 64 - L.height * k / 2, L.width * k, L.height * k); } });
      [jp, iw, jp].forEach((m, i) => { const x = base[0] + enx * (5.5 + i * 1.6) - eS.ux * i * 1.2, z = base[1] + enz * (5.5 + i * 1.6) - eS.uz * i * 1.2; const pole = new THREE.Mesh(new THREE.CylinderGeometry(.06, .08, 9, 6), fm); pole.position.set(x, G + 4.5, z); grp.add(pole); const f = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.2), m); f.position.set(x + eS.ux * .92, G + 8.2, z + eS.uz * .92); f.rotation.y = Math.atan2(enx, enz); grp.add(f); });
      const planter = new THREE.MeshStandardMaterial({ color: 0xb4ada2, roughness: .85 }), shrub = new THREE.MeshStandardMaterial({ color: 0x3f6b33, roughness: 1 });
      for (const f of [.55, .75]) { const p = at(E0, E1, eS.l * f), ry = Math.atan2(enx, enz); box(5.5, .7, 1.6, planter, p[0] + enx * 6.2, .35, p[1] + enz * 6.2, ry); box(5.2, .6, 1.3, shrub, p[0] + enx * 6.2, 1.0, p[1] + enz * 6.2, ry); }
      for (let k = 0; k < 3; k++) { const p = at(E0, E1, eS.l * .62); box(14, .16 * (k + 1), 3.6 - k * 1.1, planter, p[0] + enx * (2.6 + (3.6 - k * 1.1) / 2), .08 * (k + 1), p[1] + enz * (2.6 + (3.6 - k * 1.1) / 2), Math.atan2(enx, enz)); } } }
}

function buildTenjinSouth() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'TenjinSouth'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .6, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const mRoof = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: .9 }), mGrey = new THREE.MeshStandardMaterial({ color: 0xb4b6b5, roughness: .7 });
  const edgeAt = (L, f) => { let tot = 0; const seg = []; for (let i = 1; i < L.length; i++) { const l = Math.hypot(L[i][0] - L[i - 1][0], L[i][1] - L[i - 1][1]); seg.push([L[i - 1], L[i], l, tot]); tot += l; } const s = f * tot; for (const [a, b, l, s0] of seg) if (s <= s0 + l + 1e-6) { const t = (s - s0) / l, ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l; return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, ux, uz, len: tot }; } };
  const outN = (p, sg) => [p.uz * sg, -p.ux * sg]; // tj3Line/cceWallBand과 같은 바깥 방향
  const logoAt = (key, o, x, y, z, nx, nz, maxW) => { const t = () => { const L = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg[key]; if (!L) return setTimeout(t, 800); const m = logo3D(L, o); if (!m) return; const w = m.userData.w || 6; if (maxW && w > maxW) m.scale.setScalar(maxW / w); mountLogo(m, x + nx * .15, G + y, z + nz * .15, nx, nz, grp); }; t(); };
  // 공용 텍스처(캔버스로 그림 — 사진 붙이기 아님)
  const curtain = T('tsCurtain', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#7fa6c4'); gr.addColorStop(.5, '#a9c6da'); gr.addColorStop(1, '#5d86a6'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(225,232,236,.9)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); g.fillRect(0, 0, w, 4); g.fillStyle = 'rgba(40,60,80,.25)'; g.fillRect(0, h * .78, w, h * .22); });
  const beige = T('tsBeige', 256, 256, (g, w, h) => { g.fillStyle = '#d9cdb5'; g.fillRect(0, 0, w, h); g.fillStyle = '#b9ad96'; g.fillRect(0, h * .62, w, 6); g.fillStyle = '#7d8e98'; g.fillRect(0, h * .7, w, h * .08); g.fillStyle = 'rgba(0,0,0,.05)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 2, h); });
  const shopT = T('tsShop', 256, 256, (g, w, h) => { g.fillStyle = '#2c3135'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,238,205,.55)'; g.fillRect(8, h * .22, w - 16, h * .78); g.fillStyle = '#d8d2c4'; g.fillRect(0, 0, w, h * .16); g.fillRect(w / 2 - 6, h * .16, 12, h); });
  const mCurt = mat(curtain, .1, .5), mBeige = mat(beige, .8), mShop = mat(shopT, .4, .1);
  // ════ 1) 솔라리아 터미널 빌딩(福岡三越 · 西鉄福岡(天神)駅) ════
  { const S = [[630.3, -310.9], [576.7, -380.2], [558.3, -418.7], [553.7, -419.6], [548.5, -416.4], [544.6, -413.8], [538.6, -410.0], [532.0, -405.8], [527.0, -402.6], [528.8, -391.5], [531.2, -382.0], [540.3, -370.1], [542.2, -369.5], [543.6, -369.0], [543.7, -366.8], [546.4, -363.4], [550.2, -361.3], [551.0, -358.7], [552.1, -355.5], [596.7, -293.9], [600.6, -289.3]];
    const N = [[690.8, -229.9], [689.0, -232.3], [643.1, -294.7], [630.3, -310.9], [600.6, -289.3], [614.0, -272.3], [654.7, -218.3], [660.8, -219.6], [659.1, -222.3], [673.6, -225.8]];
    const HS = 53.5, HN = 46, sgS = fkPolyOrient(S);
    for (const [P, H] of [[S, HS], [N, HN]]) { cceWallBand(grp, kgOffsetPoly(P, .2), 0, 8.5, mShop, 5, 8.5); cceWallBand(grp, P, 8.5, H, mBeige, 6, 4.6); kgFlat(grp, P, mRoof, H, 6); collide(P, 0, H); }
    // 남동 모서리 곡면 유리 커튼월(남면 + 곡면 모서리, 9층 위로 지붕까지)
    const GL = S.slice(2, 14); tj3Line(grp, GL, sgS, 8.5, HS, mCurt, 3, 4.5, .35); tj3Line(grp, GL, sgS, 0, 8.5, mShop, 5, 8.5, .45);
    // 서면 최상부 유리 띠(사진: 공원 쪽에서 본 높은 부분 꼭대기 층)
    // 警固公園 쪽 서면(S0→S1→S2): Commons 'Kego Park and Fukuoka Mitsukoshi Building 2' 비례 — 위쪽 파란 유리 커튼월(가로 멀리언 강조)이 왼쪽(北) 40m·가운데 31m·오른쪽 36m까지 내려오고, 가운데에 21~31m 세로 유리 띠
    { const WL = S.slice(0, 2), sub = (f0, f1) => { const a = edgeAt(WL, f0), b = edgeAt(WL, f1); return [[a.x, a.z], [b.x, b.z]]; };
      const blueT = T('tsBlueCW2', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#4f6f96'); gr.addColorStop(.5, '#7d9bbd'); gr.addColorStop(1, '#466589'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(30,45,70,.45)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y + 44, w, 8); g.fillStyle = 'rgba(190,200,210,.7)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 3); g.fillStyle = 'rgba(190,200,210,.45)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 2, h); });
      const mBlue = mat(blueT, .08, .6); tj3Line(grp, sub(0, .22), sgS, 40, HS, mBlue, 6, 4.6, .3); tj3Line(grp, sub(.22, .47), sgS, 31, HS, mBlue, 6, 4.6, .3); tj3Line(grp, sub(.47, 1), sgS, 36, HS, mBlue, 6, 4.6, .3); tj3Line(grp, sub(.32, .39), sgS, 21, 31, mBlue, 6, 4.6, .32); tj3Line(grp, S.slice(1, 3), sgS, 36, HS, mBlue, 6, 4.6, .3);
      // 西鉄 로고(낮은 북쪽 몸체 서면 꼭대기 — 스트리트뷰 2023.3): Commons 'Nishitetsu logo vector.svg'
      const sgN = fkPolyOrient(N), p = edgeAt([[643.1, -294.7], [630.3, -310.9]], .5), [nx, nz] = outN(p, sgN), im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => { const m = logo3D(im, { h: 1.9, res: 140, dayEI: .2 }); if (!m) return; const w = m.userData.w || 6; if (w > 12) m.scale.setScalar(12 / w); mountLogo(m, p.x + nx * .2, G + 41.6, p.z + nz * .2, nx, nz, grp); };
      im.src = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/08/Nishitetsu_logo_vector.svg/1280px-Nishitetsu_logo_vector.svg.png'; }
    // 유리 원통(PLATEAU 63.5m 원형 꼭짓점: 중심 549,-367 반지름 5.3, OSM 외곽의 볼록한 부분과 일치)
    const cylT = curtain.clone(); cylT.needsUpdate = true; cylT.repeat.set(10, 12); const mCyl = mat(cylT, .1, .5);
    for (const [cx, cz, r, top] of [[549.0, -367.0, 5.3, 63.5]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, top - 8.5, 28, 1, true), mCyl); c.position.set(cx, G + 8.5 + (top - 8.5) / 2, cz); c.castShadow = true; grp.add(c); const cap = new THREE.Mesh(new THREE.CylinderGeometry(r + .25, r + .25, .6, 28), mGrey); cap.position.set(cx, G + top, cz); grp.add(cap); }
    // 옥상 철골 프레임(PLATEAU 67m 상자 자리 · 사진: 속이 빈 철골 틀)
    { const C = [[574, -371.5], [580, -376], [590.5, -362], [585, -357.5]], y0 = HS, y1 = 67, bars = [], th = .45;
      const bar = (a, b) => bars.push([a, b]); for (let i = 0; i < 4; i++) { const a = C[i], b = C[(i + 1) % 4]; for (const y of [y0, (y0 + y1) / 2, y1]) bar([a[0], y, a[1]], [b[0], y, b[1]]); bar([a[0], y0, a[1]], [a[0], y1, a[1]]); bar([a[0], y0, a[1]], [b[0], (y0 + y1) / 2, b[1]]); bar([b[0], (y0 + y1) / 2, b[1]], [a[0], y1, a[1]]); }
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(th, th, 1), new THREE.MeshStandardMaterial({ color: 0xdfe2e3, roughness: .4, metalness: .5 }), bars.length), M4 = new THREE.Matrix4(), V = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), Q = new THREE.Quaternion();
      bars.forEach(([a, b], k) => { const A = new THREE.Vector3(a[0], G + a[1], a[2]), B = new THREE.Vector3(b[0], G + b[1], b[2]), d = B.clone().sub(A), l = d.length(); Q.setFromUnitVectors(Z, d.normalize()); M4.compose(A.add(B).multiplyScalar(.5), Q, V.set(1, 1, l)); im.setMatrixAt(k, M4); }); im.castShadow = true; grp.add(im); }
    // 옥상 기계실(PLATEAU 63m 상자)
    { const P = [[576.5, -321.5], [584, -327], [590.5, -319], [582.5, -313.5]]; cceWallBand(grp, P, HS, 63, mGrey, 4, 4); kgFlat(grp, P, mRoof, 63, 4); }
    // 渡辺通り 면: 빨간 세로 간판 + 흰 세로 현수막(사진 위치 비례)
    { const L = S.slice(18, 20); for (const [f, w, y0, y1, col] of [[.16, 2.6, 12, 40, 0xc8101e], [.55, 3.4, 16, 44, 0xf2f1ec]]) { const p = edgeAt(L, f), [nx, nz] = outN(p, sgS); const b = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, .5), new THREE.MeshStandardMaterial({ color: col, roughness: .5 })); b.position.set(p.x + nx * .9, G + (y0 + y1) / 2, p.z + nz * .9); b.rotation.y = Math.atan2(nx, nz); b.castShadow = true; grp.add(b); } }
    // 공식 로고(Commons 'MITSUKOSHI logo.svg': 왼쪽 23.5%가 丸越 마크, 나머지가 MITSUKOSHI 글자) — 건물에서는 빨간 글자, 빨간 원판 위 흰 마크
    const mark = (x, y, z, nx, nz, r) => { const d = new THREE.Mesh(new THREE.CylinderGeometry(r, r, .3, 32), new THREE.MeshStandardMaterial({ color: 0xc8101e, roughness: .45 })); d.rotation.x = Math.PI / 2; d.rotation.z = 0; const holder = new THREE.Group(); holder.position.set(x + nx * .2, G + y, z + nz * .2); holder.rotation.y = Math.atan2(nx, nz); d.position.z = 0; holder.add(d); grp.add(holder); logoAt('mitsukoshi', { h: r * 1.55, crop: [0, .235], tint: '#ffffff', dayEI: .2 }, x + nx * .25, y, z + nz * .25, nx, nz); };
    { const p = edgeAt(S.slice(8, 12), .45), [nx, nz] = outN(p, sgS); logoAt('mitsukoshi', { h: 3.6, crop: [.235, 1], tint: '#d3141f', dayEI: .12 }, p.x + nx * .4, 40, p.z + nz * .4, nx, nz, 22); }
    { const p = edgeAt(S.slice(2, 5), .25), [nx, nz] = outN(p, sgS); mark(p.x + nx * .4, 48.5, p.z + nz * .4, nx, nz, 2.6); }
    { const p = edgeAt(S.slice(0, 2), .62), [nx, nz] = outN(p, sgS); logoAt('mitsukoshi', { h: 2.6, crop: [.235, 1], tint: '#d3141f', dayEI: .12 }, p.x + nx * .45, 38.6, p.z + nz * .45, nx, nz, 17); }
    { const p = edgeAt(S.slice(0, 2), .17), [nx, nz] = outN(p, sgS); mark(p.x + nx * .45, 48.2, p.z + nz * .45, nx, nz, 3.2); } }
  // ════ 2) 솔라리아 플라자 ════
  //   남면(警固公園 쪽): Commons 'Solaria Plaza the view from Kego Park'(2023.11 정면) 비례 그대로 — 0.12m/px
  //     · 아래 몸체(0~43m): 밝은 회갈색 판넬 + 가로 띠창 4줄(24·28.4·33·37.6m, 하늘색 유리 사이사이 짙은 회색 판), 서쪽 'SOLARIA PLAZA' 빨간 글자(19.3m)와 판 3개(16.7m)
  //     · 가운데 아래(0~24.5m, 폭 약 41m): 짙은 회색 철골 틀 + 유리 상자(층마다 옅은 청록 띠), 입구 위 'SOLARIA PLAZA'
  //     · 탑(43~69m): 가는 띠창 5줄(45.5~58.4m) + 61~63m 안으로 굽은 검은 창 띠 + 맨 위 판넬에 'SOLARIA'
  //     · 남서 모서리 검은 곡면 유리(스트리트뷰 2020.3·2023.3)
  //   서면(天神15号線 쪽): 스트리트뷰 2024.12 — 회색 금속 타일 + 세로 유리 슬릿, 43~48m 검은 가로 루버 왕관, 1층 'SOLARIA HOTEL' 차양, 남쪽 끝 지하주차장 입구
  { const B = [[748.2, -248.8], [726.3, -241.1], [706.6, -235.0], [693.7, -232.0], [653.0, -285.8], [652.7, -289.3], [697.9, -302.7], [727.9, -313.1]];
    const NB = [[688, -244], [698, -273], [731, -289.5], [734.4, -292.5], [748.0, -248.6], [697, -232]];
    const TW = [[659, -282], [730.0, -306.5], [734.4, -292.5], [694, -278], [679.5, -274], [667.5, -271]];
    const sgB = fkPolyOrient(B), sgT = fkPolyOrient(TW), sgN = fkPolyOrient(NB);
    const one = (L, sg, y0, y1, m, w, off = .03) => tj3Line(grp, L, sg, y0, y1, m, sg > 0 ? -w : w, y1 - y0, off); // 한 장 그림이 바깥에서 왼→오로 읽히게
    const plazaT = T('tsPlaza3', 256, 1024, (g, w, h) => { const H = 69, Y = m => h - m / H * h; g.fillStyle = '#b4aea4'; g.fillRect(0, 0, w, h); const R = rng(21); for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.03)`; g.fillRect(R() * w, R() * h, 6, 3); }
      g.fillStyle = 'rgba(70,66,60,.28)'; for (let x = 0; x < w; x += 35.2) g.fillRect(x, 0, 1.5, h); for (let m = 2.3; m < H; m += 2.3) g.fillRect(0, Y(m), w, 1);
      const rib = (y0, y1, dark) => { const a = Y(y1), b = Y(y0); const gr = g.createLinearGradient(0, a, 0, b); gr.addColorStop(0, '#a9cbe6'); gr.addColorStop(1, '#5e93c6'); g.fillStyle = gr; g.fillRect(0, a, w, b - a); g.fillStyle = '#4e5458'; for (const [x0, x1] of dark) g.fillRect(x0 * w, a, (x1 - x0) * w, b - a); g.fillStyle = 'rgba(235,240,242,.9)'; for (let x = 0; x < w; x += 16) g.fillRect(x, a, 1.5, b - a); g.fillStyle = 'rgba(120,118,112,.6)'; g.fillRect(0, b, w, 2); };
      rib(23.4, 24.6, [[.05, .2]]); rib(27.8, 29.0, []); rib(32.4, 33.6, [[.55, .68]]); rib(37.0, 38.2, [[.3, .42], [.8, .9]]);
      for (const y of [45.1, 48.2, 51.5, 54.7, 58.0]) rib(y, y + .9, []);
      g.fillStyle = 'rgba(70,66,60,.3)'; g.fillRect(0, Y(43.1), w, 2); });
    const mPl = new THREE.MeshStandardMaterial({ map: plazaT, roughness: .85 }), plW = (L, sg, y0, y1) => tj3Line(grp, L, sg, y0, y1, mPl, 35.2, 69);
    const greyT = T('tsPlazaW', 256, 256, (g, w, h) => { g.fillStyle = '#a7aaab'; g.fillRect(0, 0, w, h); const R = rng(23); for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.05)`; g.fillRect(R() * w, R() * h, 4, 2); } g.fillStyle = 'rgba(60,64,66,.22)'; for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 1, h); for (let y = 0; y < h; y += 8) g.fillRect(0, y, w, 1); g.fillStyle = 'rgba(50,54,56,.45)'; for (let y = 0; y < h; y += 128) g.fillRect(0, y, w, 2); }); // 6m × 6m, 잔 타일
    const mGreyW = new THREE.MeshStandardMaterial({ map: greyT, roughness: .5, metalness: .35 });
    const ribs = (L, sg) => { const m = mGreyW; tj3Line(grp, L, sg, 6.2, 43, m, 6, 6); };
    const W = [B[7], B[0]], others = [B[0], B[1], B[2], B[3], B[4], B[5], B[6], B[7]];
    tj3Line(grp, B.concat([B[0]]), sgB, 0, 6.2, mShop, 5, 6.2, .2); plW(others, sgB, 6.2, 43); ribs(W, sgB); kgFlat(grp, B, mRoof, 43, 6); collide(B, 0, 43);
    // 43~48m 왕관: 검은 가로 루버 유리
    const louvT = T('tsLouv', 128, 128, (g, w, h) => { g.fillStyle = '#1d2226'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) { g.fillStyle = '#4d5960'; g.fillRect(0, y, w, 3); } g.fillStyle = '#5c666c'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 2, h); });
    tj3Line(grp, NB.concat([NB[0]]), sgN, 43, 48, new THREE.MeshStandardMaterial({ map: louvT, roughness: .3, metalness: .5 }), 4, 2, .6); kgFlat(grp, NB, mRoof, 48, 6);
    // 탑 43~69: 남·동면은 띠창, 서쪽 끝면은 회색 타일 + 세로 유리 슬릿
    const TWs = [TW[5], TW[0]], TWw = [TW[1], TW[2]]; plW(TWs, sgT, 43, 69); tj3Line(grp, TWw, sgT, 43, 69, mGreyW, 6, 6); plW([TW[2], TW[3], TW[4], TW[5]], sgT, 43, 69); kgFlat(grp, TW, mRoof, 69, 6); collide(TW, 0, 69);
    // 탑 61~63m 안으로 굽은 검은 창 띠(남면, 위 판넬이 처마처럼 덮음)
    { const p0 = TW[0], p1 = TW[1], N = 12, L = []; const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), ux = (p1[0] - p0[0]) / l, uz = (p1[1] - p0[1]) / l, nx = uz * sgT, nz = -ux * sgT; for (let i = 0; i <= N; i++) { const f = i / N, d = -.9 * Math.sin(Math.PI * f) - .25; L.push([p0[0] + ux * l * f + nx * d, p0[1] + uz * l * f + nz * d]); }
      const bandT = T('tsTopBand', 256, 64, (g, w, h) => { g.fillStyle = '#2b3135'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 32) { const gr = g.createLinearGradient(x, 0, x + 30, h); gr.addColorStop(0, '#59646b'); gr.addColorStop(1, '#262c30'); g.fillStyle = gr; g.fillRect(x + 3, 6, 26, h - 12); } });
      tj3Line(grp, L, sgT, 61.0, 63.0, new THREE.MeshStandardMaterial({ map: bandT, roughness: .25, metalness: .45 }), 3.2, 2); plW([p0, p1], sgT, 43, 61.0); plW([p0, p1], sgT, 63.0, 69);
      const soff = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: .8, side: THREE.DoubleSide }); for (const y of [61.0, 63.0]) { const pts = L.concat([p1, p0]); const m = meshFromTris(triPoly([pts]), soff, 4, G + y); grp.add(m); } }
    // 서쪽 끝면 세로 유리 슬릿 2줄
    const slitT = T('tsSlit', 64, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#6f93b4'); gr.addColorStop(1, '#a9c7de'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#d7dcdd'; g.fillRect(0, 0, 4, h); g.fillRect(w - 4, 0, 4, h); for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 3); });
    const mSlit = new THREE.MeshStandardMaterial({ map: slitT, roughness: .1, metalness: .4 }), slit = (L, f, wd, y0, y1) => { const p = edgeAt(L, f), [nx, nz] = outN(p, sgB); const s = new THREE.Mesh(new THREE.PlaneGeometry(wd, y1 - y0), mSlit); s.position.set(p.x + nx * .05, G + (y0 + y1) / 2, p.z + nz * .05); s.rotation.y = Math.atan2(nx, nz); grp.add(s); };
    slit(W, .12, 1.0, 7, 69); slit(W, .30, 1.6, 7, 69); slit(W, .56, .9, 9, 43);
    // 서면 1층: SOLARIA HOTEL 차양 + 주차장 입구(B2·B3 안내판)
    { const p = edgeAt(W, .66), [nx, nz] = outN(p, sgB), ry = Math.atan2(nx, nz); const cn = new THREE.Mesh(new THREE.BoxGeometry(12, .45, 3.2), new THREE.MeshStandardMaterial({ color: 0x24282b, roughness: .5, metalness: .4 })); cn.position.set(p.x + nx * 1.6, G + 4.6, p.z + nz * 1.6); cn.rotation.y = ry; grp.add(cn);
      ntText('SOLARIA HOTEL', '#d9c58f', .5, p.x + nx * 3.25, 4.6, p.z + nz * 3.25, nx, nz, { d: .03, w: 500, font: 'Georgia,"Times New Roman",serif' }); }
    { const p = edgeAt(W, .07), [nx, nz] = outN(p, sgB), ry = Math.atan2(nx, nz); const op = new THREE.Mesh(new THREE.PlaneGeometry(8, 4.2), new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 1 })); op.position.set(p.x + nx * .06, G + 2.1, p.z + nz * .06); op.rotation.y = ry; grp.add(op);
      const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g2 = c.getContext('2d'); g2.fillStyle = '#f3f1ea'; g2.fillRect(0, 0, 512, 96); g2.fillStyle = '#d11f26'; g2.font = `700 34px ${CC_JP_FONT}`; g2.textBaseline = 'middle'; g2.fillStyle = '#222'; g2.fillText('B2階 駐車場', 14, 30); g2.fillText('B3階 駐車場', 270, 30); g2.fillStyle = '#d11f26'; g2.fillText('高さ制限 2.9m', 14, 72); g2.fillText('高さ制限 2.1m', 270, 72);
      const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const sg2 = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.2), new THREE.MeshStandardMaterial({ map: tx, roughness: .6 })); sg2.position.set(p.x + nx * .1, G + 3.7, p.z + nz * .1); sg2.rotation.y = ry; grp.add(sg2); }
    // 남서 모서리 검은 곡면 유리
    { const c = B[7], r = 2.6, a0 = Math.atan2(B[6][1] - c[1], B[6][0] - c[0]), a1 = Math.atan2(B[0][1] - c[1], B[0][0] - c[0]); const cg = T('tsCornerG', 128, 128, (g, w, h) => { g.fillStyle = '#1f2529'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = '#56636b'; g.fillRect(0, y, w, 3); } });
      const mid = Math.atan2(Math.sin(a0) + Math.sin(a1), Math.cos(a0) + Math.cos(a1)) + Math.PI, cx = c[0] + Math.cos(mid) * -r * .55, cz = c[1] + Math.sin(mid) * -r * .55; const cy = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 36.8, 20, 1, true), new THREE.MeshStandardMaterial({ map: cg, roughness: .2, metalness: .5 })); cy.position.set(cx, G + 6.2 + 18.4, cz); cy.material.map.repeat.set(3, 9); grp.add(cy); }
    // 남면 가운데 유리 아트리움: 짙은 회색 철골 틀(기둥 1.2m·보) + 유리 상자, 층마다 옅은 청록 띠 — 폭 41m, 높이 24.5m
    { const SF = [B[5], B[6], B[7]], fa = .272, fb = .786, LA = sgB > 0 ? fb : fa, RA = sgB > 0 ? fa : fb; // 바깥(남쪽)에서 본 왼끝·오른끝 비율
      const lenSF = Math.hypot(B[6][0] - B[5][0], B[6][1] - B[5][1]) + Math.hypot(B[7][0] - B[6][0], B[7][1] - B[6][1]), wA = (fb - fa) * lenSF;
      const P_ = f => edgeAt(SF, f), A = [P_(fa), P_(B5f()), P_(fb)].map(p => [p.x, p.z]); function B5f() { return Math.hypot(B[6][0] - B[5][0], B[6][1] - B[5][1]) / lenSF; }
      const fAt = t => LA + (RA - LA) * t, off = (f, o) => { const p = P_(f), [nx, nz] = outN(p, sgB); return [p.x + nx * o, p.z + nz * o, nx, nz]; }, fL = d => LA + (LA > RA ? 1 : -1) * d / lenSF; // t: 아트리움 왼→오, d: 왼끝에서 더 왼쪽 거리
      const atrT = T('tsAtrium2', 1024, 640, (g, w, h) => { const X = f => f * w, Y = m => h - m / 24.5 * h; g.fillStyle = '#2b2f32'; g.fillRect(0, 0, w, h);
        const glass = (x0, x1, y0, y1) => { const gr = g.createLinearGradient(0, Y(y1), 0, Y(y0)); gr.addColorStop(0, '#a6c8cf'); gr.addColorStop(.5, '#7fa3ad'); gr.addColorStop(1, '#5d7d86'); g.fillStyle = gr; g.fillRect(X(x0), Y(y1), X(x1) - X(x0), Y(y0) - Y(y1)); g.fillStyle = 'rgba(40,50,55,.35)'; for (let k = 0; k < 6; k++) { const x = X(x0) + (X(x1) - X(x0)) * (k + .5) / 6; g.fillRect(x - 10, Y(y1) + 6, 20, Y(y0) - Y(y1) - 10); } };
        const bays = [[.035, .37], [.40, .725], [.755, .965]];
        for (const [x0, x1] of bays) { for (const [y0, y1] of [[.6, 7.4], [9.2, 13.2], [13.9, 17.6], [18.3, 21.6]]) glass(x0 + .006, x1 - .006, y0, y1); g.fillStyle = '#bfe0e2'; for (const y of [13.2, 17.6]) g.fillRect(X(x0), Y(y + .7), X(x1) - X(x0), Y(y) - Y(y + .7)); const xm = (x0 + x1) / 2; g.fillStyle = '#c8e3e6'; g.fillRect(X(xm) - 4, Y(21.6), 8, Y(9.2) - Y(21.6)); }
        g.fillStyle = '#3a4145'; for (const [x0, x1] of bays) g.fillRect(X(x0), Y(23.6), X(x1) - X(x0), Y(22.2) - Y(23.6)); g.fillStyle = 'rgba(255,236,200,.35)'; for (const [x0, x1] of bays) g.fillRect(X(x0) + 8, Y(23.4), X(x1) - X(x0) - 16, 8);
        g.fillStyle = '#23272a'; g.fillRect(X(.40), Y(9.2), X(.725) - X(.40), Y(7.4) - Y(9.2)); });
      one(A, sgB, 0, 24.5, new THREE.MeshStandardMaterial({ map: atrT, roughness: .25, metalness: .3, emissive: 0x3a3224, emissiveMap: atrT, emissiveIntensity: .25 }), wA, .32);
      const fr = new THREE.MeshStandardMaterial({ color: 0x2b2f32, roughness: .55, metalness: .3 });
      for (const t of [0, .37, .40, .725, .755, 1]) { const [x, z, nx, nz] = off(fAt(t), .75); const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 24.5, .9), fr); b.position.set(x, G + 12.25, z); b.rotation.y = Math.atan2(nx, nz); b.castShadow = true; grp.add(b); }
      tj3Line(grp, A, sgB, 22.9, 24.5, fr, 4, 1.6, 1.2);
      { const [x, z, nx, nz] = off(fAt(.5625), 1.0), [x2, z2] = off(fAt(.5625) + (RA - LA) * .1, 1.0), dx = (x2 - x) / (.1 * wA), dz = (z2 - z) / (.1 * wA); logoAt('solaria', { h: .9, res: 160, tint: '#f2f2ee', dayEI: .4 }, x - dx * 1.6, 8.3, z - dz * 1.6, nx, nz, 4.2); ntText('PLAZA', '#f2f2ee', .62, x + dx * 2.5, 8.3, z + dz * 2.5, nx, nz, { d: .04, w: 600 }); }
      // 서쪽 판넬(아트리움 왼쪽 8.4m 지점): 빨간 SOLARIA PLAZA + 판 3개
      { const [x, z, nx, nz] = off(fL(10.8), .05); logoAt('solaria', { h: 1.5, res: 200, tint: '#c4252c', dayEI: .2 }, x, 19.4, z, nx, nz, 5.4); }
      { const [x, z, nx, nz] = off(fL(5.9), .05); ntText('PLAZA', '#c4252c', 1.1, x, 19.4, z, nx, nz, { d: .1, w: 600 }); }
      const plq = (k, bg, draw) => { const c = document.createElement('canvas'); c.width = 128; c.height = 128; const g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 128, 128); draw && draw(g); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.7, .12), new THREE.MeshStandardMaterial({ map: tx, roughness: .5 })); const [x, z, nx, nz] = off(fL(10.5 - k * 2.1), .1); m.position.set(x, G + 16.7, z); m.rotation.y = Math.atan2(nx, nz); grp.add(m); };
      plq(0, '#f4f4f2', g => { g.fillStyle = '#3b6fb6'; g.fillRect(14, 40, 100, 10); g.fillStyle = '#555'; g.fillRect(14, 62, 100, 6); g.fillRect(14, 76, 70, 6); }); plq(1, '#1a1a1a', g => { g.fillStyle = '#c8202a'; g.beginPath(); g.arc(64, 54, 28, 0, 7); g.fill(); g.fillStyle = '#ddd'; g.fillRect(24, 96, 80, 8); });
      plq(2, '#3c5a9e', g => { g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 22px Georgia,serif'; g.fillText('SOLARIA', 64, 58); g.font = '700 18px Georgia,serif'; g.fillText('HOTEL', 64, 84); }); }
    // SOLARIA 로고: 탑 남면 동쪽 위(은회색 입체 글자)
    { const tp = edgeAt([TW[0], TW[1]], .16), [nx, nz] = outN(tp, sgT); logoAt('solaria', { h: 3.4, res: 220, tint: '#e9eaea', dayEI: .35 }, tp.x, 66.0, tp.z, nx, nz, 17); } }
  // ════ 3) 파르코 신관(2014, 지상 6층) + 福岡駅通り 위 유리 연결다리 2개 ════
  { const P = [[794.0, -101.6], [761.7, -91.6], [771.3, -63.9], [772.4, -60.2], [773.2, -57.6], [775.6, -51.0], [781.8, -47.5], [807.0, -54.0]], H = 32.5;
    const dia = T('tsParcoNew', 256, 256, (g, w, h) => { g.fillStyle = '#eceeef'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c9cdd0'; g.lineWidth = 2; for (let k = -w; k < w * 2; k += 64) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + h * .5, h); g.stroke(); } for (let y = 0; y < h; y += 64) { g.fillStyle = 'rgba(0,0,0,.05)'; g.fillRect(0, y, w, 2); } });
    const lit = T('tsParcoShop', 256, 256, (g, w, h) => { g.fillStyle = '#f3efe6'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,214,150,.75)'; for (let x = 0; x < w; x += 64) g.fillRect(x + 10, 10, 44, h - 10); g.fillStyle = '#ffffff'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 10, h); });
    cceWallBand(grp, kgOffsetPoly(P, .2), 0, 7.5, mat(lit, .3, .05, { emissive: 0x3a3226, emissiveMap: lit }), 4, 7.5); cceWallBand(grp, P, 7.5, H, mat(dia, .4, .15), 6, 6); kgFlat(grp, P, mRoof, H, 6); collide(P, 0, H);
    { const R = [[775.5, -95.5], [790.5, -100.5], [796.5, -77], [789, -75], [778, -89.5]]; cceWallBand(grp, R, H, 34.5, mGrey, 4, 2); kgFlat(grp, R, mRoof, 34.5, 4); }
    // 연결다리: 本館 동면 x≈757.2 ↔ 新館 서면 x≈769.2 (z≈-70 단면), 사진 비례로 높이 추정
    const glassT = T('tsBridgeGlass', 256, 128, (g, w, h) => { g.fillStyle = '#f2f3f3'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,224,170,.8)'; g.fillRect(0, h * .12, w, h * .6); g.fillStyle = '#e8ebec'; for (let x = 0; x < w; x += 32) g.fillRect(x, h * .12, 3, h * .6); g.fillStyle = '#cfd5d8'; g.fillRect(0, h * .72, w, h * .28); });
    const mBr = new THREE.MeshStandardMaterial({ map: glassT, roughness: .3, metalness: .1, emissive: 0x2a2418, emissiveMap: glassT });
    const mW = new THREE.MeshStandardMaterial({ color: 0xe6e8e8, roughness: .5 }); for (const [y0, y1] of [[11.5, 16.5], [21.5, 26.5]]) { const bx = new THREE.Mesh(new THREE.BoxGeometry(14, y1 - y0, 9), [mW, mW, mW, mW, mBr, mBr]); bx.position.set(763.2, G + (y0 + y1) / 2, -70); bx.castShadow = true; grp.add(bx); }
    for (const z of [-74.2, -65.8]) { for (const s of [-1, 1]) { const br = new THREE.Mesh(new THREE.BoxGeometry(.35, 6.4, .35), mGrey); br.position.set(763.2 + s * 2.2, G + 19, z); br.rotation.z = s * .62; grp.add(br); } const po = new THREE.Mesh(new THREE.BoxGeometry(.35, 5, .35), mGrey); po.position.set(763.2, G + 19, z); grp.add(po); } /* 두 다리 사이 철골(사진: V자 사선 + 기둥) */ }
}
// ── 캐널시티 博多 ノースビル(キャナルシティ劇場 동) + 맞은편 立体駐車場 — GLB의 덩어리(노스 24m 상자·민무늬 원통) 교체
//  외곽: OSM way 209365727(ノースビル) / 738985383(주차장), 높이: PLATEAU 2024 LOD2 타일 직접 판독(ノースビル 지붕 44.0m, 주차장 bldg_7a508d11 20m·7층 運輸倉庫施設)
//  외관: 위키미디어 커먼즈 'Gionmachi 276th St SSE/NW ...'(2024), 'Footbridge of Canal City Hakata on Kokutai Road' + Google 스트리트뷰(2024.12) 대조
//   · 276번가 쪽 곡면: 1~3층 크레이지 페이빙 석재 + 감청색 띠, 위는 크림 타일 + 금색 가로줄, 작은 창
//   · 북동 모서리 탑: 회녹색 가로 리브 원통 + 흰 첨탑 3개 + 세로 금색 「CANAL CITY」(공식 로고의 글자를 잘라 씀), 아래에 곡면 테라스 3단·보라 기둥
//   · 주차장: 남색 철골 기둥 + 청록 사선 브레이스 + 베이지 스팬드럴 + 메쉬 난간, 1층 상점
function buildCanalNorth() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'CanalNorth'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const mRoof = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: .9 });
  // GLB 덩어리 숨기기(충돌체에서도 제거)
  { let n = 0; const t = () => { const r = world.canal; if (!r) { if (++n < 7200) setTimeout(t, 500); return; } for (const nm of ['north', 'north_cyl']) { const o = r.getObjectByName(nm); if (!o) continue; o.visible = false; o.traverse(m => { const i = colliders.indexOf(m); if (i >= 0) colliders.splice(i, 1); }); } }; t(); }
  // ── 텍스처(캔버스로 그림)
  const stone = T('cnStone', 256, 256, (g, w, h) => { const P = [], rr = rng(31); for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) P.push([(x + .15 + rr() * .7) * w / 6, (y + .15 + rr() * .7) * h / 6, .85 + rr() * .3]);
    const im = g.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let d1 = 1e9, d2 = 1e9, s = 1; for (const [px, py, k] of P) for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) { const d = Math.hypot(x - px - ox, y - py - oy); if (d < d1) { d2 = d1; d1 = d; s = k; } else if (d < d2) d2 = d; }
      const edge = d2 - d1 < 3.2, i = (y * w + x) * 4, b = edge ? 92 : (176 + (s - 1) * 120 - d1 * .35); im.data[i] = b * 1.02; im.data[i + 1] = b * .9; im.data[i + 2] = b * .7; im.data[i + 3] = 255; }
    g.putImageData(im, 0, 0); });
  const navy = new THREE.MeshStandardMaterial({ color: 0x2b3448, roughness: .5, metalness: .2 });
  const cream = T('cnCream', 256, 256, (g, w, h) => { g.fillStyle = '#e6d9c0'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(120,100,70,.18)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 2); g.fillStyle = '#c9a868'; g.fillRect(0, h * .78, w, h * .12); });
  const brown = T('cnBrown', 256, 256, (g, w, h) => { g.fillStyle = '#a65a3c'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(60,25,15,.25)'; for (let x = 0; x < w; x += 24) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 12) g.fillRect(0, y, w, 1); g.fillStyle = '#7d8486'; g.fillRect(0, h * .82, w, h * .1); g.fillStyle = '#3b4248'; g.fillRect(w * .3, h * .3, w * .1, h * .3); });
  const creamWin = T('cnCreamWin', 256, 256, (g, w, h) => { g.fillStyle = '#e6dcc8'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(120,100,70,.16)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); g.fillStyle = '#d98a5a'; g.fillRect(0, h * .8, w, h * .07); g.fillStyle = '#4a5a68'; g.fillRect(w * .4, h * .3, w * .12, h * .3); });
  const shop = T('cnShop', 256, 256, (g, w, h) => { g.fillStyle = '#2d3236'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,236,200,.5)'; g.fillRect(10, h * .2, w - 20, h * .8); g.fillStyle = '#8a7c66'; g.fillRect(0, 0, w, h * .14); });
  // ── 본체(ノースビル): OSM 외곽에서 탑 원통 부분만 빼고, PLATEAU 44.0m
  const B = [[-355.9, -51.1], [-362.0, -49.3], [-381.1, -46.3], [-389.4, -51.6], [-394.2, -55.8], [-398.8, -60.5], [-401.7, -64.6], [-407.3, -75.6], [-414.1, -105.4], [-410.5, -106.7], [-409.2, -109.6], [-406.0, -111.6], [-396.7, -116.5], [-393.6, -113.8], [-388.1, -112.2], [-383.8, -112.0], [-380.6, -112.8], [-376.9, -114.0], [-374.6, -115.8], [-373.0, -113.9], [-370.2, -116.1], [-354.7, -104.4], [-355.5, -61.0], [-357.4, -60.5]];
  const H = 44, sg = fkPolyOrient(B), N = B.slice(1, 4), E = B.slice(3, 9), S = B.slice(8, 22), W = B.slice(21).concat([B[0], B[1]]);
  // 북면(탑 옆): 갈색 타일 + 회색 띠
  tj3Line(grp, N, sg, 0, 6, mat(shop, .4), 5, 6); tj3Line(grp, N, sg, 6, H, mat(brown, .8), 4, 5.5);
  // 276번가 곡면: 석재 0~13.5m(4.5m마다 감청 띠) + 크림 타일·금색 줄
  tj3Line(grp, E, sg, 0, 13.5, mat(stone, .9), 4.5, 4.5); for (const y of [4.1, 8.6, 13.1]) tj3Line(grp, E, sg, y, y + .9, navy, 4, 1, .12);
  tj3Line(grp, E, sg, 13.5, H, mat(cream, .75), 6, 5.5);
  // 남·서면: 크림 타일 + 주황 줄 + 작은 창, 1층 상점
  for (const L of [S, W]) { tj3Line(grp, L, sg, 0, 6, mat(shop, .4), 5, 6); tj3Line(grp, L, sg, 6, H, mat(creamWin, .75), 6, 4.8); }
  kgFlat(grp, B, mRoof, H, 6); collide(B, 0, H);
  // ── 북동 모서리 탑: OSM 외곽 볼록부 = 중심(-359.3,-46.3) 반지름 3.9m. 원통 꼭대기·첨탑 높이는 사진 비례 추정
  const TC = [-359.3, -46.3], R = 3.9, TOP = 43; // 스트리트뷰(2024.12) 대조: 원통 꼭대기 ≈ 바로 뒤 갈색 매스 지붕(PLATEAU 44m)과 같은 높이, 그 위로 첨탑만 나옴
  { const rib = T('cnRib', 128, 128, (g, w, h) => { g.fillStyle = '#82938f'; g.fillRect(0, 0, w, h); g.fillStyle = '#b9c6c3'; g.fillRect(0, 0, w, 10); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 10, w, 4); g.fillStyle = 'rgba(255,255,255,.08)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); }); const rt = rib.clone(); rt.needsUpdate = true; rt.repeat.set(6, TOP / 1.8);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(R, R, TOP, 40, 1, true), mat(rt, .45, .35)); cyl.position.set(TC[0], G + TOP / 2, TC[1]); cyl.castShadow = true; grp.add(cyl); collide(Array.from({ length: 12 }, (_, i) => [TC[0] + Math.cos(i / 12 * 6.283) * R, TC[1] + Math.sin(i / 12 * 6.283) * R]), 0, TOP);
    const capM = new THREE.MeshStandardMaterial({ color: 0xdfe3e2, roughness: .4, metalness: .3 }); const cap = new THREE.Mesh(new THREE.CylinderGeometry(R + .3, R + .3, .9, 40), capM); cap.position.set(TC[0], G + TOP + .45, TC[1]); grp.add(cap);
    const face = 75 * Math.PI / 180; for (const [da, r, h] of [[0, .6, 7], [Math.PI / 2, .45, 5.5], [-Math.PI / 2, .45, 5.5]]) { const a = face + da, sp = new THREE.Mesh(new THREE.ConeGeometry(r, h, 12), new THREE.MeshStandardMaterial({ color: 0xf2f3f2, roughness: .35 })); sp.position.set(TC[0] + Math.cos(a) * 2.3, G + TOP + .9 + h / 2, TC[1] + Math.sin(a) * 2.3); sp.castShadow = true; grp.add(sp); }
    // 아래 곡면 테라스 3단(회색 난간 띠) + 보라 기둥 — 건물 밖(북·서쪽)으로만
    const arc = (r, a0, a1, n = 28) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [TC[0] + Math.cos(a) * r, TC[1] + Math.sin(a) * r]; });
    const a0 = -40 * Math.PI / 180, a1 = 200 * Math.PI / 180, mPar = new THREE.MeshStandardMaterial({ color: 0x8e9898, roughness: .6, metalness: .2, side: THREE.DoubleSide }), mSlab = new THREE.MeshStandardMaterial({ color: 0xc9cccc, roughness: .7, side: THREE.DoubleSide });
    for (const [y, r] of [[4.6, 7.6], [9.2, 7.1], [13.8, 6.6]]) { const L = arc(r, a0, a1); tj3Line(grp, L, 1, y - .35, y + 1.1, mPar, 4, 1.45); const ring = []; for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1]; ring.push(TC[0], 0, TC[1], x1, 0, z1, x2, 0, z2); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3)); g.computeVertexNormals(); const sl = new THREE.Mesh(g, mSlab); sl.position.y = G + y - .35; sl.receiveShadow = true; grp.add(sl); }
    const colM = new THREE.MeshStandardMaterial({ color: 0x8c6f7d, roughness: .55 }); for (let i = 0; i < 6; i++) { const a = a0 + (a1 - a0) * (i + .5) / 6, c = new THREE.Mesh(new THREE.CylinderGeometry(.4, .4, 14.9, 12), colM); c.position.set(TC[0] + Math.cos(a) * 6.9, G + 7.45, TC[1] + Math.sin(a) * 6.9); c.castShadow = true; grp.add(c); }
    // 세로 금색 「CANAL CITY」: 공식 로고(Commons 'Canal City Hakata logo.png')의 글자 획만 잘라 한 글자씩 입체화
    const doLetters = im => { const W0 = im.width, H0 = im.height, c = document.createElement('canvas'); c.width = W0; c.height = H0; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const D = g.getImageData(0, 0, W0, H0).data;
      const y0 = Math.floor(H0 * .29), y1 = Math.ceil(H0 * .57), isL = (x, y, part) => { const i = (y * W0 + x) * 4, r = D[i], gg = D[i + 1], b = D[i + 2], a = D[i + 3]; if (a < 160) return false; return part === 0 ? (b > r + 60 && gg > 125) : (r > 205 && gg > 205 && b > 205); };
      const letters = []; for (const [part, xa, xb] of [[0, .04, .48], [1, .5, .86]]) { let cur = null; for (let x = Math.floor(W0 * xa); x <= Math.ceil(W0 * xb); x++) { let any = false; for (let y = y0; y < y1; y++) if (isL(x, y, part)) { any = true; break; } if (any && !cur) cur = [x, x]; else if (any) cur[1] = x; else if (cur) { letters.push([part, cur[0], cur[1]]); cur = null; } } if (cur) letters.push([part, cur[0], cur[1]]); }
      const cvs = letters.filter(([, a, b]) => b - a >= 3).map(([part, xa, xb]) => { const w = xb - xa + 1, lc = document.createElement('canvas'); lc.width = w + 4; lc.height = y1 - y0 + 4; const lg = lc.getContext('2d'), od = lg.createImageData(lc.width, lc.height); for (let y = y0; y < y1; y++) for (let x = xa; x <= xb; x++) if (isL(x, y, part)) { const j = ((y - y0 + 2) * lc.width + (x - xa + 2)) * 4; od.data[j] = od.data[j + 1] = od.data[j + 2] = 255; od.data[j + 3] = 255; } lg.putImageData(od, 0, 0); const big = document.createElement('canvas'); big.width = lc.width * 4; big.height = lc.height * 4; const bg = big.getContext('2d'); bg.imageSmoothingEnabled = true; bg.drawImage(lc, 0, 0, big.width, big.height); return big; });
      if (cvs.length !== 9) { console.warn('canal letters', cvs.length); return; } // C A N A L / C I T Y
      const nx = Math.cos(face), nz = Math.sin(face); let y = TOP - 3.2; cvs.forEach((lc, k) => { if (k === 5) y -= 1.6; const m = logo3D(lc, { h: 2.3, tint: '#d9a62a', dayEI: .25, res: 160 }); if (m) mountLogo(m, TC[0] + nx * (R + .05), G + y, TC[1] + nz * (R + .05), nx, nz, grp); y -= 2.9; }); };
    { let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.canal; if (im) return doLetters(im); if (++n < 40) return setTimeout(t, 800); heroImg('https://upload.wikimedia.org/wikipedia/commons/5/5e/Canal_City_Hakata_logo.png').then(i => i && doLetters(i)); }; t(); }
    // OPA 공식 로고(흰 글자): 탑 아래 입구 위 — 스트리트뷰(2024.12)
    heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/6/6b/OPA_Logo.svg/960px-OPA_Logo.svg.png').then(im => { if (!im) return; const a = 120 * Math.PI / 180, nx = Math.cos(a), nz = Math.sin(a); const m = logo3D(im, { h: 1.3, tint: '#ffffff', dayEI: .3 }); if (m) { const w = m.userData.w || 3; if (w > 4) m.scale.setScalar(4 / w); mountLogo(m, TC[0] + nx * 7.75, G + 3.2, TC[1] + nz * 7.75, nx, nz, grp); } }); }
  // ── 맞은편 立体駐車場(PLATEAU bldg_7a508d11, 20m, 1층 상점 + 주차 6개 층)
  { const P = [[-463.1, -88.2], [-464.8, -95.3], [-436.1, -101.5], [-427.4, -61.9], [-441.3, -58.8], [-445.2, -76.8], [-453.9, -75.1]], HP = 20, psg = fkPolyOrient(P), FH = (HP - 4.4) / 6;
    const deck = T('cnDeck', 256, 256, (g, w, h) => { g.fillStyle = '#23272b'; g.fillRect(0, 0, w, h); g.fillStyle = '#3a4046'; g.fillRect(0, h * .55, w, h * .1); g.fillStyle = '#cbbda5'; g.fillRect(0, h * .62, w, h * .38); g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, h * .62, w, 3); g.strokeStyle = 'rgba(190,200,205,.55)'; g.lineWidth = 1; for (let x = 0; x < w; x += 6) { g.beginPath(); g.moveTo(x, h * .3); g.lineTo(x + 18, h * .58); g.stroke(); g.beginPath(); g.moveTo(x + 18, h * .3); g.lineTo(x, h * .58); g.stroke(); } g.fillStyle = '#9aa3a6'; g.fillRect(0, h * .28, w, 4); });
    const wood = T('cnWood', 256, 128, (g, w, h) => { g.fillStyle = '#9c7f61'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 10) { g.fillStyle = y % 20 ? '#a88a6a' : '#8f7356'; g.fillRect(0, y, w, 9); } g.fillStyle = '#2b2f31'; g.fillRect(w * .1, h * .45, w * .8, h * .55); g.fillStyle = 'rgba(255,232,190,.55)'; g.fillRect(w * .12, h * .5, w * .76, h * .5); });
    cceWallBand(grp, kgOffsetPoly(P, .2), 0, 4.4, mat(wood, .7), 6, 4.4); cceWallBand(grp, P, 4.4, HP, mat(deck, .8), 6, FH); kgFlat(grp, P, mRoof, HP, 6); collide(P, 0, HP);
    // 남서 모서리(管絃通り 시작점) = 좁은 세로창이 난 회색 콘크리트 계단탑(커먼즈 'Kangen Dōri ENE from Gionmachi 276th St' 2024), 남동 끝 = 베이지 막힌 벽
    const beigeM = new THREE.MeshStandardMaterial({ map: T('cnBeigePanel', 128, 128, (g, w, h) => { g.fillStyle = '#c9bba7'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(80,60,40,.18)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 2); }), roughness: .8 });
    { const conc = T('cnStairConc', 128, 256, (g, w, h) => { g.fillStyle = '#a9a7a1'; g.fillRect(0, 0, w, h); const R2 = rng(63); for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(${R2() < .5 ? '70,70,68' : '220,218,212'},.08)`; g.fillRect(R2() * w, R2() * h, 2 + R2() * 10, 2 + R2() * 6); } g.fillStyle = 'rgba(60,60,58,.35)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 2); g.fillRect(w / 2, 0, 2, h); g.fillStyle = '#e8eaea'; g.fillRect(w * .62, 8, 10, 40); g.fillStyle = '#56626a'; g.fillRect(w * .62 + 2, 10, 6, 36); });
      const C = [[-436.1, -101.5], [-441.6, -100.3], [-440.6, -95.6], [-435.1, -96.8]]; cceWallBand(grp, kgOffsetPoly(C, .3), 0, HP + 3.0, mat(conc, .85), 3.2, FH); kgFlat(grp, kgOffsetPoly(C, .3), mRoof, HP + 3.0, 4); }
    { const C = [[-465.5, -96.0], [-459.8, -97.2], [-458.6, -91.7], [-464.0, -88.5]]; cceWallBand(grp, kgOffsetPoly(C, .3), 0, HP + .8, beigeM, 3, 6); kgFlat(grp, kgOffsetPoly(C, .3), mRoof, HP + .8, 4); }
    // ── 주차동 남쪽 캐널시티 평면 주차장(OSM: 祇園町276号線·祇園町2749号線(管絃通り)·イーストビル 북동 동 사이 공터, PLATEAU 건물 없음)
    //  입구 구조물: Google 스트리트뷰(2024.12, 사용자 사진 3장) 대조 — 276번가를 따라 북→남으로
    //   S1 작은 루버 박스(「搬入口」) + 덩굴 철골탑 / IN 차로 위 금색 초승달 아치·회색 철골 보·빨간 「高さ制限2.1M」 / S2 긴 루버 박스(캐널시티 P 안내판·「空」) + 덩굴 틀
    //   / OUT 차로 / S3 남쪽 모퉁이 루버 받침 + 4단 철골 격자 덩굴 틀(≈13m, 파란 P·장애인 P 표지). 치수는 사진 비례 추정
    { const LOT = [[-438.6, -109.0], [-466.4, -102.6], [-485.0, -100.9], [-490.0, -108.8], [-487.6, -110.4], [-490.4, -116.6], [-493.0, -116.4], [-497.6, -125.6], [-469.6, -139.0], [-452.5, -139.6], [-443.4, -132.6], [-439.6, -123.6]];
      const asph = T('cnLot2', 256, 256, (g, w, h) => { g.fillStyle = '#55585b'; g.fillRect(0, 0, w, h); const R2 = rng(41); for (let i = 0; i < 1400; i++) { g.fillStyle = R2() < .5 ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.05)'; g.fillRect(R2() * w, R2() * h, 2, 2); } });
      kgFlat(grp, LOT, mat(asph, .95), .04, 8);
      const inLot = (x, z) => { let c = false; for (let i = 0, j = LOT.length - 1; i < LOT.length; j = i++) { const [xi, zi] = LOT[i], [xj, zj] = LOT[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
      const F = [[-436.0, -108.6], [-438.0, -117.8], [-439.8, -123.0], [-442.8, -129.4], [-445.6, -133.6], [-455.5, -140.5]]; // 276번가 쪽 경계(보도 안쪽 2m)
      const fAt = s => { for (let i = 0; i + 1 < F.length; i++) { const l = Math.hypot(F[i + 1][0] - F[i][0], F[i + 1][1] - F[i][1]); if (s <= l || i === F.length - 2) { const k = s / l, ux = (F[i + 1][0] - F[i][0]) / l, uz = (F[i + 1][1] - F[i][1]) / l; return { x: F[i][0] + (F[i + 1][0] - F[i][0]) * k, z: F[i][1] + (F[i + 1][1] - F[i][1]) * k, ux, uz, nx: uz, nz: -ux }; } s -= l; } }; // n = 주차장 안쪽(동쪽)
      const dSeg = (x, z) => { let m = 1e9; for (let i = 0; i + 1 < F.length; i++) { const [ax, az] = F[i], [bx, bz] = F[i + 1], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz))); m = Math.min(m, Math.hypot(x - ax - dx * t, z - az - dz * t)); } return m; };
      // 주차 구획: 북동 동 북서면(-469.5,-139.8)→(-498.6,-125.7)과 나란한 직각 주차, 2.5m 폭·5m 깊이·차로 6m (스트리트뷰: 흰 실선 직각 구획)
      { const ux = -.9, uz = .4357, nx = .4357, nz = .9, ox = -472.0, oz = -136.0, lines = [], seg = (x1, z1, x2, z2) => { if (inLot(x1, z1) && inLot(x2, z2) && dSeg(x1, z1) > 8 && dSeg(x2, z2) > 8) lines.push([x1, z1, x2, z2]); };
        for (let band = 0; band < 6; band++) { const b0 = 1.2 + band * 16; for (const [r0, r1] of [[b0, b0 + 5], [b0 + 11, b0 + 16]]) { for (let a = -40; a <= 40; a += 2.5) { const x1 = ox + ux * a + nx * r0, z1 = oz + uz * a + nz * r0, x2 = ox + ux * a + nx * r1, z2 = oz + uz * a + nz * r1; seg(x1, z1, x2, z2); }
            const rb = r0 === b0 ? r1 : r0; for (let a = -40; a < 40; a += 2.5) seg(ox + ux * a + nx * rb, oz + uz * a + nz * rb, ox + ux * (a + 2.5) + nx * rb, oz + uz * (a + 2.5) + nz * rb); } }
        const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .02, 1), new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: .8 }), lines.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0);
        lines.forEach(([x1, z1, x2, z2], i) => { const l = Math.hypot(x2 - x1, z2 - z1); Q.setFromAxisAngle(Yv, Math.atan2(x2 - x1, z2 - z1)); M4.compose(new THREE.Vector3((x1 + x2) / 2, G + .06, (z1 + z2) / 2), Q, new THREE.Vector3(.13, 1, l)); im.setMatrixAt(i, M4); }); im.receiveShadow = true; grp.add(im); }
      // 재료
      const louv = T('cnLouver2', 128, 64, (g, w, h) => { g.fillStyle = '#7b8083'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) { g.fillStyle = '#a7adb0'; g.fillRect(0, y, w, 3); g.fillStyle = '#5c6164'; g.fillRect(0, y + 5, w, 2); } g.fillStyle = '#4e5356'; g.fillRect(0, 0, 2, h); });
      const louvM = mat(louv, .55, .35), stM = new THREE.MeshStandardMaterial({ color: 0x4a5054, roughness: .5, metalness: .55 }), capM = new THREE.MeshStandardMaterial({ color: 0x8c9194, roughness: .6, metalness: .3 });
      const vine = T('cnVine2', 128, 128, (g, w, h) => { g.clearRect(0, 0, w, h); const R2 = rng(83); for (let i = 0; i < 900; i++) { const v = R2(); g.fillStyle = v < .35 ? '#3c6229' : v < .65 ? '#2a4420' : v < .88 ? '#58803a' : '#7c9a52'; g.beginPath(); g.ellipse(R2() * w, R2() * h, 2 + R2() * 4, 1.5 + R2() * 3, R2() * 3, 0, 7); g.fill(); } });
      const vineM = new THREE.MeshStandardMaterial({ map: vine, alphaTest: .4, side: THREE.DoubleSide, roughness: .95 });
      const box = (cx, cz, yaw, w, h, d, m, y0 = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(cx, G + y0 + h / 2, cz); b.rotation.y = yaw; b.castShadow = b.receiveShadow = true; grp.add(b); return b; };
      const steel = new THREE.BoxGeometry(1, 1, 1), stI = []; // 철골 부재(InstancedMesh로 모음)
      const beam = (a, b, t = .2) => stI.push([a, b, t]);
      // 구조물: s0~s1(경계선 거리), 깊이 dp, 루버 받침 높이 hb, 위 철골 틀 단수·단 높이·덩굴 밀도
      const struct = (s0, s1, dp, hb, tiers, th, dens) => { const p0 = fAt(s0), p1 = fAt(s1), L = s1 - s0, cx = (p0.x + p1.x) / 2 + p0.nx * dp / 2, cz = (p0.z + p1.z) / 2 + p0.nz * dp / 2, yaw = Math.atan2(p0.ux, p0.uz);
        box(cx, cz, yaw, dp, hb, L, louvM); box(cx, cz, yaw, dp + .3, .25, L + .3, capM, hb); collide([[p0.x, p0.z], [p1.x, p1.z], [p1.x + p0.nx * dp, p1.z + p0.nz * dp], [p0.x + p0.nx * dp, p0.z + p0.nz * dp]], 0, hb);
        if (!tiers) return { cx, cz, yaw, top: hb };
        const top = hb + tiers * th, C = [[0, 0], [L, 0], [L, dp], [0, dp]].map(([s, o]) => { const q = fAt(s0 + s); return [q.x + p0.nx * o, q.z + p0.nz * o]; }), V = (i, y) => new THREE.Vector3(C[i][0], G + y, C[i][1]);
        const nPost = Math.max(2, Math.round(L / 3.2)); for (let k = 0; k <= nPost; k++) for (const side of [0, 1]) { const q = fAt(s0 + L * k / nPost), x = q.x + p0.nx * dp * side, z = q.z + p0.nz * dp * side; beam(new THREE.Vector3(x, G + hb, z), new THREE.Vector3(x, G + top, z), .2); }
        for (let t = 1; t <= tiers; t++) { const y = hb + t * th; for (let i = 0; i < 4; i++) beam(V(i, y), V((i + 1) % 4, y), .18); }
        for (let t = 0; t < tiers; t++) { const y0 = hb + t * th + .15, y1 = y0 + th - .25; // 덩굴 판: 바깥 4면, 아래 단일수록 빽빽(사진)
          const ring = C.concat([C[0]]); tj3Line(grp, ring, fkPolyOrient(C), y0, y1, vineM, 4, th * (dens + t * .25), .05); }
        return { cx, cz, yaw, top }; };
      const S1 = struct(0, 3.6, 3.6, 3.6, 2, 2.9, 1.0), S2 = struct(10.6, 21.0, 4.2, 3.6, 2, 2.3, .9), S3 = struct(27.2, 38.4, 4.6, 3.0, 4, 2.5, .8);
      // 철골 부재 InstancedMesh
      { const im = new THREE.InstancedMesh(steel, stM, 400), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 1, 0); let k = 0; const flush = () => { im.count = k; im.instanceMatrix.needsUpdate = true; };
        const put = ([a, b, t]) => { const d = b.clone().sub(a), l = d.length(); Q.setFromUnitVectors(Z, d.normalize()); M4.compose(a.clone().add(b).multiplyScalar(.5), Q, new THREE.Vector3(t, l, t)); im.setMatrixAt(k++, M4); };
        // IN 차로 위 회색 철골 보(S1 덩굴탑 ↔ S2 틀, 높이 6.2m) + 보 아래 빨간 높이제한 바
        const a = fAt(3.6), b = fAt(10.6), yb = 6.2; for (const o of [.4, 3.2]) beam(new THREE.Vector3(a.x + a.nx * o, G + yb, a.z + a.nz * o), new THREE.Vector3(b.x + b.nx * o, G + yb, b.z + b.nz * o), .28);
        for (let s = 3.6; s <= 10.61; s += 1.75) { const q = fAt(s); beam(new THREE.Vector3(q.x + q.nx * .4, G + yb, q.z + q.nz * .4), new THREE.Vector3(q.x + q.nx * 3.2, G + yb, q.z + q.nz * 3.2), .14); }
        stI.forEach(put); flush(); im.castShadow = true; grp.add(im);
        const m = (fAt(7.1)), yaw = Math.atan2(m.ux, m.uz);
        // 금색 초승달 아치(폭 7.4m, 꼭대기 두께 .55m) — 차로를 가로질러 S1 꼭대기에서 S2 쪽으로
        const arch = new THREE.Mesh(ccCrescentGeo(3.7, .55, .3), new THREE.MeshStandardMaterial({ color: 0xd8a32a, roughness: .35, metalness: .55 })); arch.position.set(m.x + m.nx * .1, G + 4.4, m.z + m.nz * .1); arch.rotation.y = yaw + Math.PI / 2; arch.castShadow = true; grp.add(arch);
        const redT = ccSignTex('cnH21', 512, 64, (g, w, h) => { g.fillStyle = '#b8192c'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = `700 44px ${CC_JP_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('高さ制限2.1M', w / 2, h / 2 + 2); });
        const redM = new THREE.MeshStandardMaterial({ map: redT, roughness: .5 }), bar = new THREE.Mesh(new THREE.BoxGeometry(.12, .62, 4.6), [redM, redM, capM, capM, capM, capM]); bar.position.set(m.x + m.nx * .3, G + 5.35, m.z + m.nz * .3); bar.rotation.y = yaw; grp.add(bar);
        // 청록 P: 아치 오른쪽 끝(S2 쪽) 위 / 파란 「P↙」 안내판: S2 덩굴 틀 위
        const pM = new THREE.MeshStandardMaterial({ color: 0x14857e, roughness: .4, metalness: .3 }), q2 = fAt(10.3), pp = new THREE.Mesh(ccPGeo(1.5, .35), pM); pp.position.set(q2.x + q2.nx * .2, G + 4.9, q2.z + q2.nz * .2); pp.rotation.y = yaw + Math.PI / 2; grp.add(pp);
        const pbT = ccSignTex('cnPblue', 128, 128, (g, w, h) => { g.fillStyle = '#1f55b5'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#fff'; g.font = `800 92px ${CC_JP_FONT}`; g.textBaseline = 'middle'; g.fillText('P', 18, 66); g.lineWidth = 7; g.beginPath(); g.moveTo(108, 72); g.lineTo(80, 100); g.moveTo(80, 82); g.lineTo(80, 100); g.lineTo(98, 100); g.stroke(); });
        const q3 = fAt(12.0), pb = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, .2), [capM, capM, capM, capM, new THREE.MeshStandardMaterial({ map: pbT }), new THREE.MeshStandardMaterial({ map: pbT })]); pb.position.set(q3.x - q3.nx * .1, G + S2.top + 1.2, q3.z - q3.nz * .1); pb.rotation.y = yaw - Math.PI / 2; grp.add(pb); }
      // S2 앞 안내판: 캐널시티 P 공식 로고 + 「← IN」 + 녹색 「空」(공식 로고 이미지를 판에 인쇄)
      { const q = fAt(13.6), yaw = Math.atan2(q.ux, q.uz) - Math.PI / 2, c = document.createElement('canvas'); c.width = 512; c.height = 320; const g = c.getContext('2d');
        const paint = im => { g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, 512, 320); g.fillStyle = '#1b1b1b'; g.font = `800 120px ${CC_JP_FONT}`; g.fillText('P', 14, 120); if (im) g.drawImage(im, 92, 18, 260, 139); g.font = `800 84px ${CC_JP_FONT}`; g.fillText('← IN', 30, 270); g.fillStyle = '#0f0f0f'; g.fillRect(370, 10, 132, 300); g.fillStyle = '#2fe060'; g.font = `800 104px ${CC_JP_FONT}`; g.fillText('空', 384, 128); tex.needsUpdate = true; };
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; paint(null);
        const bd = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.62, .14), [capM, capM, capM, capM, capM, new THREE.MeshStandardMaterial({ map: tex, roughness: .5 })]); bd.position.set(q.x - q.nx * .12, G + 2.3, q.z - q.nz * .12); bd.rotation.y = yaw; grp.add(bd);
        let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.canal; if (im) return paint(im); if (++n < 40) setTimeout(t, 800); else heroImg('https://upload.wikimedia.org/wikipedia/commons/5/5e/Canal_City_Hakata_logo.png').then(i => i && paint(i)); }; t();
        // 「搬入口 高さ制限3.5m」(S1), 「OUT」(S3 앞)
        const s1T = ccSignTex('cnHannyu', 128, 160, (g, w, h) => { g.fillStyle = '#151515'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = `700 34px ${CC_JP_FONT}`; g.fillText('搬入口', w / 2, 46); g.font = `700 22px ${CC_JP_FONT}`; g.fillText('高さ制限', w / 2, 92); g.font = `800 34px ${CC_JP_FONT}`; g.fillText('3.5m', w / 2, 136); });
        const q1 = fAt(1.8), y1 = Math.atan2(q1.ux, q1.uz) + Math.PI / 2, s1 = new THREE.Mesh(new THREE.PlaneGeometry(.8, 1.0), new THREE.MeshStandardMaterial({ map: s1T })); s1.position.set(q1.x - q1.nx * .03, G + 2.4, q1.z - q1.nz * .03); s1.rotation.y = y1; grp.add(s1);
        const oT = ccSignTex('cnOut', 160, 80, (g, w, h) => { g.fillStyle = '#f2f2f0'; g.fillRect(0, 0, w, h); g.fillStyle = '#111'; g.font = `800 50px ${CC_JP_FONT}`; g.fillText('OUT', 12, 56); g.fillStyle = '#c8202c'; g.beginPath(); g.moveTo(118, 30); g.lineTo(150, 45); g.lineTo(118, 60); g.fill(); });
        const q4 = fAt(26.4), y4 = Math.atan2(q4.ux, q4.uz) - Math.PI / 2, ob = new THREE.Mesh(new THREE.BoxGeometry(1.4, .7, .1), [capM, capM, capM, capM, capM, new THREE.MeshStandardMaterial({ map: oT })]); ob.position.set(q4.x + q4.nx * .6, G + 1.6, q4.z + q4.nz * .6); ob.rotation.y = y4; grp.add(ob);
        // IN 차로 노란 발권기 + 차단봉
        const q5 = fAt(9.6), gm = box(q5.x + q5.nx * 4.6, q5.z + q5.nz * 4.6, Math.atan2(q5.ux, q5.uz), .55, 1.3, .55, new THREE.MeshStandardMaterial({ color: 0xf0b018, roughness: .5 }));
        const arm = new THREE.Mesh(new THREE.BoxGeometry(.08, .08, 3.0), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: .5 })); const q6 = fAt(8.1); arm.position.set(q6.x + q6.nx * 4.6, G + 1.05, q6.z + q6.nz * 4.6); arm.rotation.y = Math.atan2(q6.ux, q6.uz); grp.add(arm); }
      // 管絃通り 쪽 산울타리(사진 1: 보도와 주차장 사이 낮은 녹지)
      { const hm = new THREE.MeshStandardMaterial({ color: 0x2f4a26, roughness: 1 }); const A = [-441.0, -107.6], B = [-484.0, -101.2], l = Math.hypot(B[0] - A[0], B[1] - A[1]); const h = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, l), hm); h.position.set((A[0] + B[0]) / 2, G + .5, (A[1] + B[1]) / 2); h.rotation.y = Math.atan2(B[0] - A[0], B[1] - A[1]); grp.add(h); } }
    // 남색 기둥 + 청록 사선 브레이스(층마다 V자) — InstancedMesh 2개
    const cols = [], brs = []; const seg = []; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push([a, b, l]); }
    for (const [a, b, l] of seg) { const n = Math.max(1, Math.round(l / 6.6)), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, nx = uz * psg, nz = -ux * psg; for (let k = 0; k <= n; k++) { const t = k / n, cx0 = a[0] + (b[0] - a[0]) * t, cz0 = a[1] + (b[1] - a[1]) * t; if (Math.hypot(cx0 + 438.5, cz0 + 99.3) > 3.8) cols.push([cx0 + nx * .35, cz0 + nz * .35]); if (k < n && Math.hypot(a[0] + (b[0] - a[0]) * (k + .5) / n + 438.5, a[1] + (b[1] - a[1]) * (k + .5) / n + 99.3) > 5 && Math.hypot(a[0] + (b[0] - a[0]) * (k + .5) / n + 462, a[1] + (b[1] - a[1]) * (k + .5) / n + 93.4) > 5) for (let f = 0; f < 6; f++) { const t0 = k / n, t1 = (k + 1) / n, tm = (t0 + t1) / 2, y0 = 4.4 + f * FH, y1 = y0 + FH; const p = t => [a[0] + (b[0] - a[0]) * t + nx * .28, a[1] + (b[1] - a[1]) * t + nz * .28]; brs.push([p(t0), y0, p(tm), y1]); brs.push([p(t1), y0, p(tm), y1]); } } }
    const box = new THREE.BoxGeometry(1, 1, 1), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Z = new THREE.Vector3(0, 1, 0);
    const ci = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x2f4a78, roughness: .5, metalness: .3 }), cols.length); cols.forEach(([x, z], i) => { M4.compose(V.set(x, G + HP / 2, z), Q.identity(), new THREE.Vector3(.5, HP, .5)); ci.setMatrixAt(i, M4); }); ci.castShadow = true; grp.add(ci);
    const bi = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x5fb3a8, roughness: .5, metalness: .25 }), brs.length); brs.forEach(([p0, y0, p1, y1], i) => { const A = new THREE.Vector3(p0[0], G + y0, p0[1]), Bv = new THREE.Vector3(p1[0], G + y1, p1[1]), d = Bv.clone().sub(A), l = d.length(); Q.setFromUnitVectors(Z, d.normalize()); M4.compose(A.add(Bv).multiplyScalar(.5), Q, new THREE.Vector3(.22, l, .22)); bi.setMatrixAt(i, M4); }); bi.castShadow = true; grp.add(bi); }
}
// ── 캐널시티 주차장 사인 공통 형상(사진 대조: Google 스트리트뷰 2024.12 — 금색 초승달 아치·빨간 하향 화살표·청록 P·남보라 물결)
const CC_JP_FONT = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
function ccCrescentGeo(R, t, d) { // 양끝이 뾰족하고 꼭대기가 두꺼운(t) 초승달 아치, 바닥선 y=0, 폭 2R
  const c = ((R - t) ** 2 - R * R) / (2 * (R - t)), r = Math.hypot(R, c), al = Math.atan2(-c, R), s = new THREE.Shape(), n = 40;
  for (let i = 0; i <= n; i++) { const a = Math.PI * i / n; i ? s.lineTo(R * Math.cos(a), R * Math.sin(a)) : s.moveTo(R, 0); }
  for (let i = 1; i < n; i++) { const b = (Math.PI - al) - (Math.PI - 2 * al) * i / n; s.lineTo(r * Math.cos(b), c + r * Math.sin(b)); }
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 1 }); g.translate(0, 0, -d / 2); return g; }
function ccArrowGeo(h, d) { const k = h / 1.6, s = new THREE.Shape([[-.25, 1.6], [.25, 1.6], [.25, .75], [.66, .75], [0, 0], [-.66, .75], [-.25, .75]].map(([x, y]) => new THREE.Vector2(x * k, y * k))); const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); return g; }
function ccPGeo(h, d) { const k = h / 1.7, s = new THREE.Shape(); s.moveTo(0, 0); s.lineTo(.4 * k, 0); s.lineTo(.4 * k, .74 * k); s.lineTo(.72 * k, .74 * k); s.absarc(.72 * k, 1.22 * k, .48 * k, -Math.PI / 2, Math.PI / 2, false); s.lineTo(0, 1.7 * k); s.lineTo(0, 0);
  const hl = new THREE.Path(); hl.moveTo(.4 * k, 1.04 * k); hl.lineTo(.7 * k, 1.04 * k); hl.absarc(.7 * k, 1.22 * k, .18 * k, -Math.PI / 2, Math.PI / 2, false); hl.lineTo(.4 * k, 1.4 * k); hl.lineTo(.4 * k, 1.04 * k); s.holes.push(hl);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 10 }); g.translate(-.6 * k, 0, -d / 2); return g; }
function ccWaveGeo(W, a, th, d) { const n = 36, top = [], bot = []; for (let i = 0; i <= n; i++) { const x = -W / 2 + W * i / n, y = a * Math.sin(i / n * Math.PI * 2.2 + .4); top.push(new THREE.Vector2(x, y + th * (.55 + .45 * Math.sin(i / n * Math.PI)))); bot.push(new THREE.Vector2(x, y)); }
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(top.concat(bot.reverse())), { depth: d, bevelEnabled: false }); g.translate(0, 0, -d / 2); return g; }
// 글자 간판: 캔버스에 한 글자씩 그려 logo3D로 입체화(흰 글자)
function ccChar3D(ch, h, color) { const c = document.createElement('canvas'); c.width = 256; c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.font = `700 210px ${CC_JP_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 128, 140);
  const m = logo3D(c, { h, tint: color || '#ffffff', dayEI: .2, res: 120 }); return m; }
// 인쇄 간판 텍스처
function ccSignTex(key, w, h, draw) { return kgTex(key, draw, w, h); }
// ── キャナルシティ・ビジネスセンタービル + キャナルシティ・福岡ワシントンホテル + 두 건물 사이 곡면 유리 출입구(이스트빌 보행교 착지) — GLB bc_tower·wash_hotel·centerwalk 교체
//  외곽: OSM way 209365726(비즈니스센터) / 209365736(호텔) / 751001484(博多ウオーク 동쪽 경계) / 611035923(보행교)
//  규모: 비즈니스센터 = 지상10층·지하2층 SRC, 1996.4 준공(오피스나비·CBRE·에스파넷), PLATEAU 44m와 일치 → 1층 6m + 9개 층 4.13m
//        호텔 = 1층 프런트, 객실 5~13층 423실(4travel 투숙기·NAVITIME), 1~4층은 博多ウオーク와 한 몸(ja.wikipedia)
//  외관: 커먼즈 'Canal City Fukuoka Washington Hotel 2-20 Sumiyoshi 1-chōme'(2024.5) — 저층부 크림 타일 + 회색 띠·작은 창,
//        객실층 양끝 올리브 + 2층마다 노란 띠, 가운데 보라 + 비스듬히 오르는 노란 띠, 경계에 청록 유리 세로창
//        비즈니스센터: 'Gionmachi 276th St SSE'(2024.5) 원경 — 밝은 회색 곡면 + 가로 띠창
//  추정: 호텔 저층부 높이(사진 비례 ≈18.5m), 캐널 쪽 면 색 배치(도로 쪽과 같게 둠), 유리 출입구 곡률·높이
function buildCanalBizHotel() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'CanalBizHotel'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const mRoof = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: .9 });
  // 폴리라인 벽: u = 길이/us (us<=0이면 전체 길이를 0..1), v = (y-y0)/vs
  const wall = (L, sg, y0, y1, m, us, vs, off = 0) => { const pos = [], uv = [], nrm = []; let tot = 0; for (let i = 0; i + 1 < L.length; i++) tot += Math.hypot(L[i + 1][0] - L[i][0], L[i + 1][1] - L[i][1]); const U = us > 0 ? us : tot; let acc = 0;
    for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .05) continue; const nx = (z2 - z1) / l * sg, nz = -(x2 - x1) / l * sg, a = [x1 + nx * off, z1 + nz * off], b = [x2 + nx * off, z2 + nz * off], fu = u => sg > 0 ? (us > 0 ? -u : 1 - u) : u, u0 = fu(acc / U), u1 = fu((acc + l) / U), v1 = (y1 - y0) / vs; // 바깥에서 볼 때 u가 오른쪽으로 커지게
      if (sg < 0) { pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]); uv.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1); }
      else { pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1], a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]); uv.push(u0, 0, u1, v1, u1, 0, u0, 0, u0, v1, u1, v1); }
      for (let k = 0; k < 6; k++) nrm.push(nx, 0, nz); acc += l; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); const ms = new THREE.Mesh(g, m); ms.position.y = G; ms.castShadow = ms.receiveShadow = true; grp.add(ms); return { ms, tot }; };
  const plen = L => { let t = 0; for (let i = 0; i + 1 < L.length; i++) t += Math.hypot(L[i + 1][0] - L[i][0], L[i + 1][1] - L[i][1]); return t; };

  // ════════ 1) 워싱턴호텔
  const WH = [[-398.7, -120.6], [-402.9, -134.8], [-408.0, -146.2], [-413.1, -155.6], [-417.5, -161.7], [-419.0, -163.6], [-425.7, -171.5], [-431.7, -176.5], [-438.7, -181.9], [-446.6, -187.0], [-451.5, -178.4], [-448.9, -176.5], [-450.6, -173.2], [-442.7, -166.4], [-436.6, -160.3], [-430.2, -152.4], [-426.1, -146.0], [-421.9, -138.0], [-416.8, -125.7], [-413.7, -115.2], [-403.1, -117.2], [-403.5, -119.4]];
  const wsg = fkPolyOrient(WH), YP = 18.5, FLH = 2.9, NF = 9, YT = YP + NF * FLH, YTOP = YT + 1.9; // 객실 5~13층 9개 층
  const westC = WH.slice(0, 10), southE = WH.slice(9, 13), eastC = WH.slice(12, 20), northE = WH.slice(19).concat([WH[0]]);
  // 객실층 파사드 한 장(전체 길이에 맞춰 창 열 수 계산). 도로(동)쪽(보는 사람 왼쪽=남): 남쪽 끝 올리브 30% · 북쪽 끝 올리브 14%(추정), 가운데 보라, 노란 띠는 북쪽으로 오름
  const facadeTex = (key, Lm, flip) => { const draw = (g, w, h, em) => { const ppm = h / (YTOP - YP), fl = FLH * ppm, ncol = Math.max(4, Math.round(Lm / 3.0)), colW = w / ncol;
      const uO0 = flip ? .14 : .30, uO1 = flip ? .70 : .86; // 올리브 구간 = u<uO0 또는 u>uO1
      const olive = '#7c8152', purple = '#6862a6', yellow = '#e8d03c', teal = '#5c9a9c';
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
      else { g.fillStyle = olive; g.fillRect(0, 0, w, h); g.fillStyle = purple; g.fillRect(uO0 * w, (YTOP - YT) * ppm, (uO1 - uO0) * w, h);
        // 올리브: 2개 층마다 굵은 노란 띠, 사이 층은 보라 쪽 1/3만 가는 띠
        for (let k = 0; k <= NF; k++) { const yb = h - k * fl; if (k % 2 === 0) { g.fillStyle = yellow; g.fillRect(0, yb - .62 * ppm, uO0 * w, .62 * ppm); g.fillRect(uO1 * w, yb - .62 * ppm, w - uO1 * w, .62 * ppm); } else { g.fillStyle = yellow; g.fillRect(uO0 * w * .62, yb - .25 * ppm, uO0 * w * .38, .25 * ppm); g.fillRect(uO1 * w, yb - .25 * ppm, (1 - uO1) * w * .38, .25 * ppm); } }
        g.fillStyle = yellow; g.fillRect(0, (YTOP - YT) * ppm - .55 * ppm, w, .55 * ppm);
        // 보라: 층마다 노란 띠가 북쪽으로 갈수록 0.9m 오르고, 가운데에서 굵기가 바뀜
        const x0 = uO0 * w, x1 = uO1 * w, xm = (x0 + x1) / 2, rise = .9 * ppm; for (let k = 0; k < NF; k++) { const yb = h - k * fl - .15 * ppm; const yAt = x => yb - rise * (flip ? (x1 - x) : (x - x0)) / (x1 - x0);
          for (const [a, b, th] of [[x0, xm, .78], [xm, x1, .5]]) { g.fillStyle = yellow; g.beginPath(); g.moveTo(a, yAt(a)); g.lineTo(b, yAt(b)); g.lineTo(b, yAt(b) - th * ppm); g.lineTo(a, yAt(a) - th * ppm); g.fill(); } }
        g.fillStyle = teal; g.fillRect(uO0 * w - .6 * ppm, (YTOP - YT) * ppm, 1.2 * ppm, h); g.fillRect(uO1 * w - .6 * ppm, (YTOP - YT) * ppm, 1.2 * ppm, h);
        g.fillStyle = 'rgba(255,255,255,.06)'; for (let x = 0; x < w; x += .9 * ppm) g.fillRect(x, 0, 1, h); }
      const R = rng(key.length * 7 + 3); for (let k = 0; k < NF; k++) for (let c = 0; c < ncol; c++) { const u = (c + .5) / ncol; if (Math.abs(u - uO0) < .012 || Math.abs(u - uO1) < .012) continue; const ww = 1.2 * ppm, wh = 1.35 * ppm, x = (c + .5) * colW - ww / 2, y = h - k * fl - .95 * ppm - wh;
        if (em) { if (R() < .45) { g.fillStyle = R() < .5 ? '#ffd9a0' : '#ffe9c8'; g.fillRect(x + 2, y + 2, ww - 4, wh - 4); } } else { g.fillStyle = '#e9ecef'; g.fillRect(x, y, ww, wh); g.fillStyle = '#7d8f9b'; g.fillRect(x + 3, y + 3, ww - 6, wh - 6); g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(x + 3, y + 3, (ww - 6) * .45, wh - 6); } } };
    const t = T(key, 2048, 512, (g, w, h) => draw(g, w, h, false)), e = T(key + 'E', 2048, 512, (g, w, h) => draw(g, w, h, true)); t.wrapS = e.wrapS = THREE.ClampToEdgeWrapping;
    return night(new THREE.MeshStandardMaterial({ map: t, emissiveMap: e, emissive: 0xffffff, emissiveIntensity: 0, roughness: .7 })); };
  const endTex = night(new THREE.MeshStandardMaterial({ map: T('whEnd', 128, 512, (g, w, h) => { const ppm = h / (YTOP - YP), fl = FLH * ppm; g.fillStyle = '#7c8152'; g.fillRect(0, 0, w, h); g.fillStyle = '#e6cf3a'; for (let k = 0; k <= NF; k += 2) g.fillRect(0, h - k * fl - .5 * ppm, w, .5 * ppm); for (let k = 0; k < NF; k++) { const x = w / 2 - .5 * ppm, y = h - k * fl - .95 * ppm - 1.3 * ppm; g.fillStyle = '#e9ecef'; g.fillRect(x, y, ppm, 1.3 * ppm); g.fillStyle = '#7d8f9b'; g.fillRect(x + 3, y + 3, ppm - 6, 1.3 * ppm - 6); } }), roughness: .7, emissive: 0x000000 }));
  { const Le = plen(eastC), Lw = plen(westC); wall(eastC, wsg, YP, YTOP, facadeTex('whEast' + Math.round(Le), Le, false), 0, YTOP - YP); wall(westC, wsg, YP, YTOP, facadeTex('whWest' + Math.round(Lw), Lw, true), 0, YTOP - YP);
    for (const L of [southE, northE]) { const l = plen(L); wall(L, wsg, YP, YTOP, endTex, l, YTOP - YP); }
    const par = new THREE.MeshStandardMaterial({ color: 0x6e7349, roughness: .7, side: THREE.DoubleSide }); wall(WH.concat([WH[0]]), wsg, YTOP, YTOP + .6, par, 4, .6);
    kgFlat(grp, WH, mRoof, YTOP, 6); collide(WH, YP, YTOP - YP);
    for (const [x, z, sx, sz, h] of [[-418.6, -137.0, 5.5, 3.5, 2.6], [-432.0, -165.0, 4.5, 3.2, 2.2]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, h, sz), new THREE.MeshStandardMaterial({ color: 0xb9bcbc, roughness: .8 })); b.position.set(x, G + YTOP + h / 2, z); b.rotation.y = .62; b.castShadow = true; grp.add(b); } 
    // 객실층 꼭대기 띠의 흰 입체 글자 「キャナルシティ・福岡ワシントンホテル」 — 커먼즈 사진(2024.5): 도로 쪽 남단 올리브 면, 곡면을 따라 한 글자씩
    { const txt = 'キャナルシティ・福岡ワシントンホテル', segs = []; let acc = 0; for (let i = 0; i + 1 < eastC.length; i++) { const l = Math.hypot(eastC[i + 1][0] - eastC[i][0], eastC[i + 1][1] - eastC[i][1]); segs.push([acc, l, i]); acc += l; }
      const onC = s2 => { for (const [a0, l, i] of segs) if (s2 <= a0 + l) { const k = (s2 - a0) / l, [x1, z1] = eastC[i], [x2, z2] = eastC[i + 1]; return [x1 + (x2 - x1) * k, z1 + (z2 - z1) * k, (z2 - z1) / l * wsg, -(x2 - x1) / l * wsg]; } };
      [...txt].forEach((ch, k) => { const q = onC(1.6 + k * 1.13); if (!q) return; const m = ccChar3D(ch, 1.45); if (m) mountLogo(m, q[0] + q[2] * .08, G + YT + 1.0, q[1] + q[3] * .08, q[2], q[3], grp); }); } }
  // 저층부(1~4층): 博多ウオーク 동쪽 경계(276번가 쪽)부터 호텔 캐널 쪽 곡면까지. 크림 타일 + 층마다 회색 띠 + 작은 창, 1층 어두운 석재
  const POD = [[-413.7, -115.2], [-418.3, -123.1], [-424.4, -137.2], [-430.3, -146.7], [-433.2, -151.3], [-438.9, -157.6], [-449.9, -166.6], [-454.6, -170.0], [-452.3, -182.7], [-446.6, -187.0], [-438.7, -181.9], [-431.7, -176.5], [-425.7, -171.5], [-419.0, -163.6], [-417.5, -161.7], [-413.1, -155.6], [-408.0, -146.2], [-402.9, -134.8], [-398.7, -120.6], [-403.5, -119.4], [-403.1, -117.2]];
  { const psg = fkPolyOrient(POD), PFH = (YP - 4.6) / 3;
    const pod = T('whPod', 256, 256, (g, w, h) => { g.fillStyle = '#dcd2b9'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(120,110,90,.16)'; for (let x = 0; x < w; x += 21) g.fillRect(x, 0, 1, h); for (let y = 0; y < h; y += 21) g.fillRect(0, y, w, 1); g.fillStyle = '#8e8983'; g.fillRect(0, 0, w, h * .2); g.fillStyle = '#9b968e'; g.fillRect(0, h * .2, w, 3); g.fillStyle = '#5d6970'; g.fillRect(w * .44, h * .42, w * .12, h * .2); g.fillStyle = '#c9cdcf'; g.fillRect(w * .44, h * .42, w * .12, 3); });
    const podG = T('whPodG', 256, 128, (g, w, h) => { g.fillStyle = '#8f8a83'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.18)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); g.fillStyle = '#3a4146'; g.fillRect(w * .12, h * .3, w * .3, h * .7); g.fillRect(w * .58, h * .3, w * .3, h * .7); g.fillStyle = 'rgba(255,230,190,.35)'; g.fillRect(w * .14, h * .34, w * .26, h * .6); });
    wall(POD.concat([POD[0]]), psg, 0, 4.6, mat(podG, .8), 7, 4.6, .25); wall(POD.concat([POD[0]]), psg, 4.6, YP, mat(pod, .75), 6.5, PFH, .25);
    kgFlat(grp, POD, mRoof, YP - .02, 6); collide(POD, 0, YP); }

  // ════════ 2) 비즈니스센터빌(지상10층) — Google 스트리트뷰(2024.12, 사용자 사진) 대조
  //   1층: 외벽선에서 안으로 들인 유리 점포 + 외벽선 위 굵은 회색 원기둥 열주, 그 위 곡면 캐노피 / 2층: 유리 띠(멀리언)
  //   3~10층: 회색 금속 패널 + 가는 띠창, 층마다 앞으로 튀어나온 차양판이 만드는 짙은 가로 그림자선
  const BC = [[-460.0, -208.8], [-461.7, -208.5], [-461.0, -204.2], [-461.4, -200.3], [-462.4, -196.6], [-464.2, -192.7], [-467.1, -189.8], [-471.0, -187.1], [-475.3, -184.9], [-480.2, -184.5], [-485.0, -184.7], [-489.0, -186.0], [-492.2, -187.6], [-494.1, -189.8], [-495.0, -187.1], [-508.8, -194.0], [-493.0, -245.9], [-485.0, -245.7], [-484.4, -249.2], [-460.8, -260.5], [-458.7, -259.7], [-459.3, -233.9]];
  const bsg = fkPolyOrient(BC), B1 = 6.2, B2 = 10.6, BFH = 4.13, BTOP = B2 + 8 * BFH; // 3~10층 8개 층 → 43.6m (PLATEAU 44m)
  { const ring = BC.concat([BC[0]]), PI = kgOffsetPoly(BC, -2.6), ringI = PI.concat([PI[0]]);
    // 1층 안쪽 유리 점포
    const gf = T('bcGF2', 256, 128, (g, w, h) => { g.fillStyle = '#2a3036'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,238,210,.45)'; g.fillRect(4, h * .12, w - 8, h * .88); g.fillStyle = '#9aa1a6'; for (let x = 0; x < w; x += 64) g.fillRect(x, h * .1, 4, h * .9); g.fillRect(0, h * .1, w, 4); g.fillStyle = '#c9cdcf'; g.fillRect(0, 0, w, h * .1); });
    wall(ringI, bsg, 0, B1, night(new THREE.MeshStandardMaterial({ map: gf, roughness: .3, metalness: .2, emissive: 0xffe9c8, emissiveIntensity: 0 })), 6, B1);
    // 열주 아래 천장(1층 위 슬래브 밑면)
    { const sh = new THREE.Shape(BC.map(([x, z]) => new THREE.Vector2(x, -z))); sh.holes.push(new THREE.Path(PI.map(([x, z]) => new THREE.Vector2(x, -z)))); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb9bcbd, roughness: .7, side: THREE.DoubleSide })); m.position.y = G + B1 - .02; grp.add(m); }
    // 원기둥 열주: 외벽선 위 7.5m 간격(지름 1.2m, 회색)
    { const cols = []; for (let i = 0; i < BC.length; i++) { const [x1, z1] = BC[i], [x2, z2] = BC[(i + 1) % BC.length], l = Math.hypot(x2 - x1, z2 - z1); if (l < 2.5) continue; const n = Math.max(1, Math.round(l / 7.5)); for (let k = 0; k < n; k++) { const t = (k + .5) / n; cols.push([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t]); } }
      const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(.6, .6, B1, 16), new THREE.MeshStandardMaterial({ color: 0xa4a8ab, roughness: .45, metalness: .3 }), cols.length), M4 = new THREE.Matrix4(); cols.forEach(([x, z], i) => { M4.makeTranslation(x, G + B1 / 2, z); im.setMatrixAt(i, M4); }); im.castShadow = true; grp.add(im); }
    // 1층 위 캐노피(외벽선 밖 1.4m, 두께 .7m)
    { const Po = kgOffsetPoly(BC, 1.4), sh = new THREE.Shape(Po.map(([x, z]) => new THREE.Vector2(x, -z))); sh.holes.push(new THREE.Path(BC.map(([x, z]) => new THREE.Vector2(x, -z)))); const g = new THREE.ExtrudeGeometry(sh, { depth: .7, bevelEnabled: false }); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9da2a5, roughness: .5, metalness: .35 })); m.position.y = G + B1; m.castShadow = true; grp.add(m); }
    // 2층 유리 띠
    const f2 = (em) => (g, w, h) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); const R = rng(23); for (let x = 0; x < w; x += 42) if (R() < .6) { g.fillStyle = '#fff0d8'; g.fillRect(x + 4, h * .18, 34, h * .66); } return; } g.fillStyle = '#5d6b76'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(200,215,225,.35)'); gr.addColorStop(1, 'rgba(0,0,0,.1)'); g.fillStyle = gr; g.fillRect(0, h * .14, w, h * .72); g.fillStyle = '#b9bec1'; for (let x = 0; x < w; x += 42) g.fillRect(x, 0, 5, h); g.fillRect(0, 0, w, h * .14); g.fillRect(0, h * .86, w, h * .14); };
    wall(ring, bsg, B1 + .7, B2, night(new THREE.MeshStandardMaterial({ map: T('bc2F', 256, 128, f2(false)), emissiveMap: T('bc2FE', 256, 128, f2(true)), emissive: 0xffffff, emissiveIntensity: 0, roughness: .2, metalness: .35 })), 6.4, B2 - B1 - .7);
    // 3~10층: 회색 금속 패널 + 띠창
    const up = (em) => (g, w, h) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); const R = rng(31); for (let x = 0; x < w; x += 24) if (R() < .5) { g.fillStyle = R() < .5 ? '#fff1d6' : '#e6eeff'; g.fillRect(x + 2, h * .64, 21, h * .26); } return; }
      g.fillStyle = '#a3a8ac'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.06)'; for (let x = 0; x < w; x += 48) g.fillRect(x, 0, 2, h * .58); g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(0, h * .28, w, 2);
      g.fillStyle = '#c4c8cb'; g.fillRect(0, h * .58, w, h * .04); g.fillStyle = '#56606a'; g.fillRect(0, h * .62, w, h * .3); const gr = g.createLinearGradient(0, h * .62, 0, h * .92); gr.addColorStop(0, 'rgba(210,222,230,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, h * .62, w, h * .3);
      g.fillStyle = '#7d868c'; for (let x = 0; x < w; x += 24) g.fillRect(x, h * .62, 2, h * .3); g.fillStyle = '#23282d'; g.fillRect(0, h * .92, w, h * .08); };
    const upM = night(new THREE.MeshStandardMaterial({ map: T('bcUp', 256, 128, up(false)), emissiveMap: T('bcUpE', 256, 128, up(true)), emissive: 0xffffff, emissiveIntensity: 0, roughness: .45, metalness: .35 }));
    wall(ring, bsg, B2, BTOP, upM, 6.0, BFH);
    // 층마다 튀어나온 차양판(외벽선 밖 .55m, 두께 .2m) — 같은 형상을 InstancedMesh로 8개 층
    { const Po = kgOffsetPoly(BC, .55), sh = new THREE.Shape(Po.map(([x, z]) => new THREE.Vector2(x, -z))); sh.holes.push(new THREE.Path(BC.map(([x, z]) => new THREE.Vector2(x, -z)))); const g = new THREE.ExtrudeGeometry(sh, { depth: .2, bevelEnabled: false }); g.rotateX(-Math.PI / 2);
      const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0xb4b9bc, roughness: .45, metalness: .35 }), 8), M4 = new THREE.Matrix4(); for (let k = 0; k < 8; k++) { M4.makeTranslation(0, G + B2 + (k + 1) * BFH - .62, 0); im.setMatrixAt(k, M4); } im.castShadow = true; grp.add(im); }
    wall(ring, bsg, BTOP, BTOP + 1.0, new THREE.MeshStandardMaterial({ color: 0x9fa4a7, roughness: .5, side: THREE.DoubleSide }), 4, 1.0);
    kgFlat(grp, BC, mRoof, BTOP + .01, 6); collide(BC, B1, BTOP + 1 - B1); collide(PI, 0, B1);
    for (const [x, z, sx, sz, h] of [[-482, -220, 9, 6, 3.2], [-475, -240, 6, 5, 2.6], [-492, -205, 5, 4, 2.4]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, h, sz), new THREE.MeshStandardMaterial({ color: 0xb4b8b9, roughness: .8 })); b.position.set(x, G + BTOP + h / 2, z); b.rotation.y = .32; b.castShadow = true; grp.add(b); }
    // 西日本シティ銀行(OSM 노드 (-484.8,-189.3), 1층) — 공식 로고를 안쪽 유리 점포 위에
    heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/THE_NISHI-NIPPON_CITY_BANK_logo.svg/960px-THE_NISHI-NIPPON_CITY_BANK_logo.svg.png').then(im => { if (!im) return; const [x1, z1] = PI[9], [x2, z2] = PI[10], l = Math.hypot(x2 - x1, z2 - z1), nx = (z2 - z1) / l * bsg, nz = -(x2 - x1) / l * bsg; const m = logo3D(im, { h: .8, dayEI: .3 }); if (m) mountLogo(m, (x1 + x2) / 2 + nx * .12, G + B1 - .9, (z1 + z2) / 2 + nz * .12, nx, nz, grp); }); }

  // ── 캐널시티 지하주차장 램프(서쪽 통로 OSM 738985388): 보도에서 바로 내려가는 경사로 + 위 캐노피에 금색 초승달 아치·빨간 하향 화살표·청록 P·남보라 물결,
  //    왼쪽 파란 「← IN P」 안내판, 터널 입구 빨간 「高さ制限 2.0M」 + 노랑·검정 사선 띠 — Google 스트리트뷰(2024.12, 사용자 사진) 대조, 치수 추정
  { const ux = .326, uz = -.945, nx = .945, nz = .326, S0 = [-516.9, -186.4], W = 6.4, LH = 14.0, YD = -3.4, at = (s, o) => [S0[0] + ux * s + nx * o, S0[1] + uz * s + nz * o], fy = s => YD * Math.min(1, s / LH);
    // 지면 구멍: 스텐실 비트 2를 써 두고, 바닥(groundMat)과 그 자리를 덮는 도로·보도 재질은 비트 2가 있으면 그리지 않음
    const holeM = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 2, stencilWriteMask: 2, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
    const HP = [at(0, -W / 2), at(LH, -W / 2), at(LH, W / 2), at(0, W / 2)]; { const hm = kgFlat(grp, HP, holeM, .2, 4); hm.renderOrder = -3; hm.receiveShadow = false; }
    groundMat.stencilFunc = THREE.EqualStencilFunc; groundMat.stencilRef = 0; groundMat.stencilFuncMask = 3; groundMat.needsUpdate = true; // 물(비트1)·램프(비트2) 둘 다 구멍
    const xs = HP.map(p => p[0]), zs = HP.map(p => p[1]), bx0 = Math.min(...xs) - 1, bx1 = Math.max(...xs) + 1, bz0 = Math.min(...zs) - 1, bz1 = Math.max(...zs) + 1;
    const punch = () => scene.traverse(o => { if (!o.isMesh || !o.geometry || o.material === holeM || o.material === groundMat) return; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); if (b.max.y > G + 1.0 || b.min.y < G - .6 || b.max.x < bx0 || b.min.x > bx1 || b.max.z < bz0 || b.min.z > bz1) return; if (o.parent === grp) return;
      for (const m of [].concat(o.material)) { if (!m || m.stencilWrite && m !== groundMat) continue; m.stencilWrite = true; m.stencilRef = 0; m.stencilFunc = THREE.EqualStencilFunc; m.stencilFuncMask = 2; m.needsUpdate = true; } });
    punch(); setTimeout(punch, 3000); setTimeout(punch, 9000);
    // 경사로 바닥·옆벽·난간벽
    const flo = T('bcRampFloor', 128, 128, (g, w, h) => { g.fillStyle = '#a8a7a2'; g.fillRect(0, 0, w, h); g.strokeStyle = 'rgba(70,70,66,.35)'; g.lineWidth = 2; for (let x = -h; x < w; x += 10) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke(); } const R2 = rng(5); for (let i = 0; i < 300; i++) { g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(R2() * w, R2() * h, 2, 2); } });
    const conc = new THREE.MeshStandardMaterial({ color: 0x9c9b96, roughness: .9, side: THREE.DoubleSide }), N = 8, pos = [], uv = [];
    for (let i = 0; i < N; i++) { const s0 = LH * i / N, s1 = LH * (i + 1) / N, a = at(s0, -W / 2), b = at(s0, W / 2), c = at(s1, W / 2), d = at(s1, -W / 2); pos.push(a[0], fy(s0), a[1], c[0], fy(s1), c[1], b[0], fy(s0), b[1], a[0], fy(s0), a[1], d[0], fy(s1), d[1], c[0], fy(s1), c[1]); uv.push(0, s0 / 2, W / 2, s1 / 2, W / 2, s0 / 2, 0, s0 / 2, 0, s1 / 2, W / 2, s1 / 2); }
    { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat(flo, .9, 0, { side: THREE.DoubleSide })); m.position.y = G; m.receiveShadow = true; grp.add(m); }
    for (const o of [-W / 2, W / 2]) { const P2 = []; for (let i = 0; i <= N; i++) { const s = LH * i / N, p = at(s, o); P2.push([p[0], fy(s), p[1]]); } const wp = []; for (let i = 0; i < N; i++) { const [x0, y0, z0] = P2[i], [x1, y1, z1] = P2[i + 1]; wp.push(x0, y0, z0, x1, y1, z1, x1, 1.0, z1, x0, y0, z0, x1, 1.0, z1, x0, 1.0, z0); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, conc); m.position.y = G; m.castShadow = m.receiveShadow = true; grp.add(m);
      const a = at(0, o), b = at(LH, o), l = Math.hypot(b[0] - a[0], b[1] - a[1]), cap = new THREE.Mesh(new THREE.BoxGeometry(.32, .12, l), new THREE.MeshStandardMaterial({ color: 0xb6b5b0, roughness: .8 })); cap.position.set((a[0] + b[0]) / 2, G + 1.06, (a[1] + b[1]) / 2); cap.rotation.y = Math.atan2(ux, uz); grp.add(cap); }
    // 터널 입구: 위 콘크리트 벽(지하 천장 −1.3m까지) + 빨간 높이제한 바 + 노랑·검정 사선 띠, 안쪽은 어둠
    { const e = at(LH, 0), yaw = Math.atan2(ux, uz); const back = new THREE.Mesh(new THREE.PlaneGeometry(W, -YD), new THREE.MeshBasicMaterial({ color: 0x0b0c0d })); back.position.set(e[0] + ux * .3, G + YD / 2, e[1] + uz * .3); back.rotation.y = yaw + Math.PI; grp.add(back);
      const lint = new THREE.Mesh(new THREE.BoxGeometry(W, 1.3, .3), conc); lint.position.set(e[0], G - .65, e[1]); lint.rotation.y = yaw; grp.add(lint);
      const stripe = T('bcHaz', 256, 32, (g, w, h) => { g.fillStyle = '#f2c21a'; g.fillRect(0, 0, w, h); g.fillStyle = '#151515'; for (let x = -h; x < w; x += 28) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 14, h); g.lineTo(x + 14 + h, 0); g.lineTo(x + h, 0); g.fill(); } });
      const hz = new THREE.Mesh(new THREE.PlaneGeometry(W - .2, .38), new THREE.MeshStandardMaterial({ map: stripe, roughness: .6 })); hz.position.set(e[0] - ux * .17, G - 1.2, e[1] - uz * .17); hz.rotation.y = yaw + Math.PI; grp.add(hz);
      const rT = T('bcH20', 512, 64, (g, w, h) => { g.fillStyle = '#c3172a'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = `700 42px ${CC_JP_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('高さ制限  2.0M', w / 2, h / 2 + 2); });
      const rb = new THREE.Mesh(new THREE.PlaneGeometry(4.2, .5), new THREE.MeshStandardMaterial({ map: rT, roughness: .5 })); rb.position.set(e[0] - ux * 1.2, G + YD + 2.0 + .25, e[1] - uz * 1.2); rb.rotation.y = yaw + Math.PI; grp.add(rb);
      for (const o of [-1.9, 1.9]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, 1.6, 6), conc); const p = at(LH - 1.2, o); c.position.set(p[0], G + YD + 2.5 + .8 - .3, p[1]); grp.add(c); } }
    // 캐노피(램프 시작부 위, 높이 5.0~5.8m) + 동쪽 원기둥 2개
    { const cm = new THREE.MeshStandardMaterial({ color: 0x8f9496, roughness: .5, metalness: .35 }), c0 = at(4.0, -.3), cn = new THREE.Mesh(new THREE.BoxGeometry(W + 3.4, .8, 10.0), cm); cn.position.set(c0[0], G + 5.4, c0[1]);
      { const c1 = at(LH + 3.2, .6), sf = new THREE.Mesh(new THREE.BoxGeometry(W + 4.6, 1.0, 14.0), cm); sf.position.set(c1[0], G + 5.3, c1[1]); sf.rotation.y = Math.atan2(ux, uz); sf.castShadow = true; grp.add(sf); // 터널 위로 이어지는 건물 밑면(사진: 램프가 건물 아래로 들어감)
        const e2 = at(LH + .35, 0), fw = new THREE.Mesh(new THREE.BoxGeometry(W + 4.6, 4.8, .4), new THREE.MeshStandardMaterial({ color: 0x5f6468, roughness: .8 })); fw.position.set(e2[0], G + 2.4, e2[1]); fw.rotation.y = Math.atan2(ux, uz); fw.castShadow = true; grp.add(fw); } cn.rotation.y = Math.atan2(ux, uz); cn.castShadow = true; grp.add(cn);
      for (const s of [-.6, 8.4]) { const p = at(s, -W / 2 - 1.2), c = new THREE.Mesh(new THREE.CylinderGeometry(.42, .42, 5.0, 14), new THREE.MeshStandardMaterial({ color: 0xa4a8ab, roughness: .45, metalness: .3 })); c.position.set(p[0], G + 2.5, p[1]); c.castShadow = true; grp.add(c); } }
    // 아치 사인(캐노피 앞 끝 위, 도로 쪽을 봄)
    { const f = at(-.9, -.3), yaw = Math.atan2(-ux, -uz), sg = new THREE.Group(); sg.position.set(f[0], G + 5.8, f[1]); sg.rotation.y = yaw; grp.add(sg);
      const add = (geo, color, x, y, z = 0, met = .3) => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: .35, metalness: met })); m.position.set(x, y, z); m.castShadow = true; sg.add(m); return m; };
      add(ccCrescentGeo(3.0, .42, .26), 0xd9a52b, 0, 0, 0, .55);
      add(ccWaveGeo(5.6, .16, .42, .22), 0x34285f, 0, .32, .1); add(ccWaveGeo(5.6, .16, .12, .23), 0x4a6fc0, 0, .2, .12);
      add(ccArrowGeo(1.55, .3), 0xd3222c, -.75, .62, .05); add(ccPGeo(1.75, .3), 0x1b8aa0, .95, .6, .05);
      // 파란 「← IN P」 안내판(캐노피 왼쪽 끝)
      const bT = T('bcInP', 256, 160, (g, w, h) => { g.fillStyle = '#2a63c4'; g.fillRect(0, 0, w, h); g.strokeStyle = '#fff'; g.lineWidth = 4; g.strokeRect(5, 5, w - 10, h - 10); g.fillStyle = '#fff'; g.font = `800 66px ${CC_JP_FONT}`; g.fillText('←IN', 14, 100); g.font = `900 104px ${CC_JP_FONT}`; g.fillText('P', 150, 116); g.font = `700 18px ${CC_JP_FONT}`; g.fillText('キャナルシティ博多', 14, 34); g.fillRect(212, 26, 32, 26); });
      const bd = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.25, .1), [0, 0, 0, 0, 0, 0].map((_, i) => i === 4 ? new THREE.MeshStandardMaterial({ map: bT, roughness: .5 }) : new THREE.MeshStandardMaterial({ color: 0x8f9496 }))); bd.position.set(-W / 2 - .6, -1.2, .2); bd.rotation.y = .5; sg.add(bd); }
    // 발권기·「空」 표시(서쪽, 건물 쪽)
    { const p = at(2.4, W / 2 + .6), gm = new THREE.Mesh(new THREE.BoxGeometry(.55, 1.3, .55), new THREE.MeshStandardMaterial({ color: 0xf0b018, roughness: .5 })); gm.position.set(p[0], G + .65, p[1]); grp.add(gm); } }

  // ════════ 3) 두 건물 사이 곡면 유리 출입구 — 이스트빌 보행교(OSM 611035923 끝 (-460.1,-184.3), 바닥 6.2m)가 2층으로 들어오는 곳, 위에 캐널시티 공식 로고
  { const circ = (a, b, c) => { const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])), s2 = p => p[0] * p[0] + p[1] * p[1]; return [(s2(a) * (b[1] - c[1]) + s2(b) * (c[1] - a[1]) + s2(c) * (a[1] - b[1])) / d, (s2(a) * (c[0] - b[0]) + s2(b) * (a[0] - c[0]) + s2(c) * (b[0] - a[0])) / d]; };
    const P1 = [-453.2, -181.2], P2 = [-460.6, -183.4], P3 = [-462.0, -197.6], C = circ(P1, P2, P3), R = Math.hypot(P1[0] - C[0], P1[1] - C[1]);
    let a1 = Math.atan2(P1[1] - C[1], P1[0] - C[0]), a2 = Math.atan2(P2[1] - C[1], P2[0] - C[0]), a3 = Math.atan2(P3[1] - C[1], P3[0] - C[0]); const norm = a => { while (a < a1) a += 6.2832; return a; }; a2 = norm(a2); a3 = norm(a3); if (a2 > a3) { a3 -= 6.2832; a2 -= 6.2832; } // a1→a2→a3 단조
    const N = 18, ARC = Array.from({ length: N + 1 }, (_, i) => { const a = a1 + (a3 - a1) * i / N; return [C[0] + Math.cos(a) * R, C[1] + Math.sin(a) * R]; });
    const HH = 16.0, outSg = (() => { const [x1, z1] = ARC[0], [x2, z2] = ARC[1], l = Math.hypot(x2 - x1, z2 - z1), nx = (z2 - z1) / l, nz = -(x2 - x1) / l, mx = (x1 + x2) / 2, mz = (z1 + z2) / 2; return ((mx + nx - C[0]) ** 2 + (mz + nz - C[1]) ** 2) > ((mx - C[0]) ** 2 + (mz - C[1]) ** 2) ? 1 : -1; })();
    const glass = night(new THREE.MeshStandardMaterial({ color: 0x9fb9c4, roughness: .06, metalness: .4, transparent: true, opacity: .55, side: THREE.DoubleSide, emissive: 0xfff0d8, emissiveIntensity: 0, depthWrite: false }));
    wall(ARC, outSg, 0, HH, glass, 4, HH).ms.castShadow = false;
    const mm = new THREE.MeshStandardMaterial({ color: 0xd9dcdd, roughness: .35, metalness: .55 }), im = new THREE.InstancedMesh(new THREE.BoxGeometry(.16, 1, .22), mm, N + 1 + N * 3), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0); let k = 0;
    ARC.forEach(([x, z]) => { M4.compose(new THREE.Vector3(x, G + HH / 2, z), Q.identity(), new THREE.Vector3(1, HH, 1)); im.setMatrixAt(k++, M4); });
    for (let i = 0; i < N; i++) { const [x1, z1] = ARC[i], [x2, z2] = ARC[i + 1], l = Math.hypot(x2 - x1, z2 - z1); Q.setFromAxisAngle(Yv, Math.atan2(x2 - x1, z2 - z1)); for (const y of [6.2, 11.0, HH - .2]) { M4.compose(new THREE.Vector3((x1 + x2) / 2, G + y, (z1 + z2) / 2), Q, new THREE.Vector3(1, .2, (l + .02) / .22)); im.setMatrixAt(k++, M4); } }
    im.castShadow = true; grp.add(im);
    // 상단 금속 띠 + 지붕(부채꼴), 2층 바닥(보행교 높이)
    wall(ARC, outSg, HH, HH + 1.1, new THREE.MeshStandardMaterial({ color: 0xcfd3d4, roughness: .4, metalness: .45, side: THREE.DoubleSide }), 4, 1.1, .05);
    const fan = [C, ...ARC]; kgFlat(grp, fan, mRoof, HH + 1.1, 6); kgFlat(grp, fan, new THREE.MeshStandardMaterial({ color: 0xc9c2b0, roughness: .7, side: THREE.DoubleSide }), 6.2, 3);
    // 캐널시티 공식 로고(Commons 'Canal City Hakata logo.png'): 회색 바탕만 가장자리에서 지워 글자·해·물결만 입체화
    const mountCanal = im0 => { const w = im0.width, h = im0.height, c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im0, 0, 0); const D = g.getImageData(0, 0, w, h), d = D.data;
      const isBg = i => { const r = d[i], gg = d[i + 1], b = d[i + 2]; return Math.abs(r - gg) < 14 && Math.abs(gg - b) < 14 && r > 200; }; const seen = new Uint8Array(w * h), st = []; for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x); for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
      while (st.length) { const p = st.pop(); if (seen[p]) continue; seen[p] = 1; if (!isBg(p * 4)) continue; d[p * 4 + 3] = 0; const x = p % w, y = (p / w) | 0; if (x > 0) st.push(p - 1); if (x < w - 1) st.push(p + 1); if (y > 0) st.push(p - w); if (y < h - 1) st.push(p + w); }
      g.putImageData(D, 0, 0); const m = logo3D(c, { h: 3.4, dayEI: .3, res: 220, bold: .7 }); if (!m) return; const am = a2, o = [Math.cos(am), Math.sin(am)];
      mountLogo(m, C[0] + o[0] * (R + .35), G + 12.9, C[1] + o[1] * (R + .35), o[0], o[1], grp); };
    { let n = 0; const t = () => { const im0 = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.canal; if (im0) return mountCanal(im0); if (++n < 40) return setTimeout(t, 800); heroImg('https://upload.wikimedia.org/wikipedia/commons/5/5e/Canal_City_Hakata_logo.png').then(i => i && mountCanal(i)); }; t(); } }
  // GLB 정리(새 모델 상수들이 정의된 뒤에 실행)
  { let n = 0; const t = () => { const r = world.canal; if (!r) { if (++n < 7200) setTimeout(t, 500); return; } for (const nm of ['bc_tower', 'wash_hotel']) { const o = r.getObjectByName(nm); if (!o) continue; o.visible = false; o.traverse(m => { const i = colliders.indexOf(m); if (i >= 0) colliders.splice(i, 1); }); }
      // 博多ウオーク 덩어리(centerwalk, 26m)는 캐널 쪽 벽이라 남기고 호텔 저층부 높이로 낮춤 / 옛 지붕 위 설비(south_eq0) 중 새 건물 위·허공에 뜬 것만 삼각형 단위로 제거
      { const cw = r.getObjectByName('centerwalk'); if (cw) { cw.scale.y = (YP - .3) / 26; cw.updateMatrixWorld(true); } }
      { const eq = r.getObjectByName('south_eq0'), polys = [POD, WH, BC].map(P => kgOffsetPoly(P, 1.0)), inP = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
        if (eq) { eq.updateMatrixWorld(true); eq.traverse(m => { if (!m.isMesh || !m.geometry) return; const g = m.geometry, p = g.attributes.position, idx = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i), keep = [], v = new THREE.Vector3(), c = new THREE.Vector3();
          for (let t = 0; t < idx.length; t += 3) { c.set(0, 0, 0); for (let k = 0; k < 3; k++) c.add(v.fromBufferAttribute(p, idx[t + k])); c.multiplyScalar(1 / 3).applyMatrix4(m.matrixWorld); if (polys.some(P => inP(P, c.x, c.z))) continue; keep.push(idx[t], idx[t + 1], idx[t + 2]); }
          g.setIndex(keep);
          // 博多ウオーク 지붕(26m→저층부 높이로 낮춤) 위에 있던 설비는 같이 내림
          const inv = m.matrixWorld.clone().invert(), dy = 26 - (YP - .3); for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (v.y >= 25.5 && v.y <= 30.5 && v.x > -460 && v.x < -374 && v.z > -278 && v.z < -104) { v.y -= dy; v.applyMatrix4(inv); p.setXYZ(i, v.x, v.y, v.z); } } p.needsUpdate = true; g.computeBoundingSphere(); }); } } }; t(); }
}
// ── 텐진 남쪽 사거리(渡辺通り4丁目): 大丸 本館(西日本ワタナベビル) · 東館(エルガーラ) · パサージュ 유리 볼트 · 西鉄 고가(선로+고속버스 램프) · ソラリアパークサイドビル + 연결통로
//  외곽: OSM 210425400(本館) / 210425401·210425402(エルガーラ) / 798551653(パサージュ 지붕, min_level 5) / 301415499(パークサイド) / 621936767(고가 아래 건물)
//        선로 1353769399·1353769397·603407872·24604436(layer 2), 버스 램프 63682730·219837266(layer 1)
//  높이: PLATEAU 2024 타일 직접 판독 — 本館 63~67m, エルガーラ 기단 27m·39m·탑 60m·기계실 64m, 東館 북쪽 42~44m, パサージュ 지붕 28m, パークサイド 32m(옥탑 39m)
//  외관: 커먼즈 'Fukuoka-Tenjin Daimaru and Nishinippon Watanabe Building'(2015), 'Passage Dōri the SE side seen from Kokutai Dōro'(2024),
//        'Solaria Terminal Bldg the railway viaduct and the bus ramp'(2024), 'Solaria Parkside bldg the skyway to the 8th floor of this from the 5th of Solaria Terminal Bldg'(2024) + 사용자 스트리트뷰 사진
// ════ 福岡市役所 本庁舎(菊竹清訓 설계, 議会棟 1982·行政棟 1988, 지하2·지상15층, 최고 64.5m) + 西側ふれあい広場
//   평면·높이: PLATEAU bldg_b82af9aa(지붕 64m, 옥상 65·66m 띠) / 입면: Commons 'Main Bldg the W side'(2023.12)·'the ENE façade'(2025.2), 스트리트뷰 2026.8(서면 벽면녹화 2025)
//   서면(광장 쪽, 북→남): 왼 날개(가로 슬롯 발코니) · 가운데 녹화벽(창마다 화분) · 밝은 세로띠 · 어두운 코어 · 오른 날개(깊은 발코니) / 가운데 위 15층 정사각창 한 줄
//   동면(공원 쪽, 남→북): 남 날개 슬롯 · 코어 · 가운데 띠창 격자 + 위 파란 창 한 줄 · 북 날개 슬롯 / 남·북 짧은 면은 사진 없음 → 같은 슬롯 발코니(4면 발코니: 市 자료)
function buildFukuokaCityHall() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'FukuokaCityHall'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const wall = (L, sg, y0, y1, m, us, vs, off = 0) => { const pos = [], uv = [], nrm = []; let acc = 0;
    for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .05) continue; const nx = (z2 - z1) / l * sg, nz = -(x2 - x1) / l * sg, a = [x1 + nx * off, z1 + nz * off], b = [x2 + nx * off, z2 + nz * off], fu = u => sg > 0 ? -u : u, u0 = fu(acc / us), u1 = fu((acc + l) / us), v1 = (y1 - y0) / vs;
      if (sg < 0) { pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]); uv.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1); }
      else { pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1], a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]); uv.push(u0, 0, u1, v1, u1, 0, u0, 0, u0, v1, u1, v1); }
      for (let k = 0; k < 6; k++) nrm.push(nx, 0, nz); acc += l; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); const ms = new THREE.Mesh(g, m); ms.position.y = G; ms.castShadow = ms.receiveShadow = true; grp.add(ms); return ms; };
  const nmat = (key, w, h, draw, r = .7, m = 0, o = {}) => { const t = T(key, w, h, (g, W, H) => draw(g, W, H, false)), e = T(key + 'E', w, h, (g, W, H) => draw(g, W, H, true)); return night(new THREE.MeshStandardMaterial(Object.assign({ map: t, emissiveMap: e, emissive: 0xffffff, emissiveIntensity: 0, roughness: r, metalness: m }, o))); };
  const slab = (Pp, y0, y1, m) => { const ms = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(Pp.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2), m); ms.position.y = G + y0; ms.castShadow = ms.receiveShadow = true; grp.add(ms); return ms; };
  const len = L => { let s = 0; for (let i = 0; i + 1 < L.length; i++) s += Math.hypot(L[i + 1][0] - L[i][0], L[i + 1][1] - L[i][1]); return s; };
  const sub = (L, s0, s1) => { const out = []; let acc = 0; for (let i = 0; i + 1 < L.length; i++) { const a = L[i], b = L[i + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), lo = Math.max(s0, acc), hi = Math.min(s1, acc + l); if (hi > lo + 1e-6) { const f = s => [a[0] + (b[0] - a[0]) * (s - acc) / l, a[1] + (b[1] - a[1]) * (s - acc) / l]; if (!out.length) out.push(f(lo)); out.push(f(hi)); } acc += l; } return out; };
  const FP = [[484.4, -96.6], [444.2, -85.4], [443.4, -91.2], [437.5, -115.6], [418.1, -181.8], [411.5, -198.7], [409.5, -204.0], [450.7, -215.2], [454.6, -193.0]], sg = fkPolyOrient(FP);
  const H = 64, P0 = 7.4, PF = 3.69, YT = P0 + PF * 13; // 2층 바닥 7.4m, 층고 3.69m(야경 사진 창 줄 간격), 14층 천장 = 55.4m
  // ── 재질
  const grey = '#bdbab5', conc = (g, w, h, s) => { g.fillStyle = grey; g.fillRect(0, 0, w, h); const R = rng(s); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.035)`; g.fillRect(R() * w, R() * h, 4 + R() * 12, 2 + R() * 6); } };
  const plainM = mat(T('chPlain', 128, 128, (g, w, h) => { conc(g, w, h, 1); g.fillStyle = 'rgba(70,70,70,.18)'; g.fillRect(0, 0, w, 1.5); g.fillRect(0, 0, 1.5, h); }), .85);
  const holeTex = (key, b0, b1, frac, seed) => T(key, 128, 128, (g, w, h) => { conc(g, w, h, seed); g.fillStyle = 'rgba(70,70,70,.2)'; g.fillRect(0, h - 1.5, w, 1.5); const y0 = h * (1 - b1 / PF), y1 = h * (1 - b0 / PF), x0 = w * (1 - frac) / 2; g.clearRect(x0, y0, w * frac, y1 - y0); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x0, y1, w * frac, 3); });
  const slotFront = mat(holeTex('chSlotF', 1.15, 3.3, 1, 2), .85, 0, { alphaTest: .5 }), gridFront = mat(holeTex('chGridF', 1.25, 3.15, .9, 3), .8, 0, { alphaTest: .5 });
  const greenFront = mat(T('chGreenF', 128, 128, (g, w, h) => { g.fillStyle = '#4c6a38'; g.fillRect(0, 0, w, h); const R = rng(4); for (let i = 0; i < 700; i++) { g.fillStyle = ['#3a5529', '#5f8045', '#6f8f4f', '#2f4724'][i & 3]; g.beginPath(); g.arc(R() * w, R() * h, 1 + R() * 2.5, 0, 7); g.fill(); } const y0 = h * (1 - 3.1 / PF), y1 = h * (1 - 1.55 / PF), x0 = w * .12; g.clearRect(x0, y0, w * .76, y1 - y0); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x0, y1, w * .76, 2); }), .95, 0, { alphaTest: .5 });
  const winBack = (key, glassA, glassB, mull, rail) => nmat(key, 256, 128, (g, w, h, em) => { const Y = m => h * (1 - m / PF);
    if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); const R = rng(key.length * 7 + 3); for (let x = 0; x < w; x += 64) if (R() < .6) { g.fillStyle = 'rgba(255,240,215,.9)'; g.fillRect(x + 4, Y(3.05), 56, Y(1.35) - Y(3.05)); } return; }
    g.fillStyle = '#5a5c5e'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, Y(3.1), 0, Y(1.3)); gr.addColorStop(0, glassA); gr.addColorStop(1, glassB); g.fillStyle = gr; g.fillRect(0, Y(3.1), w, Y(1.3) - Y(3.1));
    g.fillStyle = mull; for (let x = 0; x < w; x += mull === '#e8e8e6' ? 51.2 : 32) g.fillRect(x, Y(3.1), 3, Y(1.3) - Y(3.1)); g.fillRect(0, Y(3.1), w, 3); if (rail) { g.fillStyle = '#d6d6d3'; g.fillRect(0, Y(2.25), w, 3); g.fillRect(0, Y(1.3), w, 4); } });
  const balWin = winBack('chBalW', '#4b5a64', '#2a3238', '#3e4347', true), ribWin = winBack('chRibW', '#a9c0cc', '#5f7684', '#e8e8e6', false), grnWin = winBack('chGrnW', '#55656e', '#2c353b', '#2f3438', false);
  const coreM = nmat('chCore', 128, 128, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,236,205,.6)'; g.fillRect(30, 40, 68, 46); return; } g.fillStyle = '#34383b'; g.fillRect(0, 0, w, h); g.fillStyle = '#4a5156'; g.fillRect(30, 40, 68, 46); g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, w, 6); }, .5, .2);
  const lightM = mat(T('chLight', 128, 128, (g, w, h) => { g.fillStyle = '#d3d1cc'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(70,70,70,.15)'; g.fillRect(0, 0, w, 1.5); g.fillStyle = '#9fa2a3'; g.fillRect(w * .78, 0, 5, h); }), .8);
  const revM = new THREE.MeshStandardMaterial({ color: 0xa9a6a1, roughness: .9, side: THREE.DoubleSide }), soffM = new THREE.MeshStandardMaterial({ color: 0xb3b0ab, roughness: .9 });
  const topWin = (key, n) => nmat(key, 256, 64, (g, w, h, em) => { const x0 = w * .14, ww = w * .72; if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,240,215,.8)'; g.fillRect(x0, h * .14, ww, h * .72); return; } conc(g, w, h, n); g.fillStyle = '#7d8790'; g.fillRect(x0 - 3, h * .12, ww + 6, h * .76); const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#8fc1e6'); gr.addColorStop(.5, '#4f8fc8'); gr.addColorStop(1, '#9cc9ea'); g.fillStyle = gr; g.fillRect(x0, h * .14, ww, h * .72); g.fillStyle = '#d9dcdc'; for (const f of [.33, .66]) g.fillRect(x0 + ww * f, h * .14, 3, h * .72); }, .2, .3);
  // ── 면 하나를 구역별로 쌓기
  const soffits = [], recess = (L, y0, y1, m, dep, us) => { wall(L, sg, y0, y1, m, us, PF, -dep); for (const [p, q] of [[L[0], L[1]], [L[L.length - 1], L[L.length - 2]]]) { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / l, uz = (q[1] - p[1]) / l, s = q === L[1] ? 1 : -1, nx = uz * sg * s, nz = -ux * sg * s; wall([p, [p[0] - nx * dep, p[1] - nz * dep]], 1, y0, y1, revM, 1, 1); } };
  const bands = (L, dep, levels) => { for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .2) continue; const ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * sg, nz = -ux * sg; for (let k = 0; k < 13; k++) for (const lv of levels) soffits.push([(x1 + x2) / 2 - nx * dep / 2, P0 + k * PF + lv, (z1 + z2) / 2 - nz * dep / 2, Math.atan2(nx, nz), l, dep]); } };
  const face = (L, zones, topN) => { const tot = len(L);
    for (const [a, b, type] of zones) { const Ls = sub(L, a * tot, b * tot); if (Ls.length < 2) continue; const zl = len(Ls);
      if (type === 'plain') wall(Ls, sg, P0, H, plainM, 4, 4);
      else if (type === 'light') wall(Ls, sg, P0, H, lightM, zl, 4);
      else if (type === 'core') { recess(Ls, P0, H - 2.6, coreM, 1.6, 3); wall(Ls, sg, H - 2.6, H, plainM, 4, 4); for (let i = 0; i + 1 < Ls.length; i++) { const [x1, z1] = Ls[i], [x2, z2] = Ls[i + 1], l = Math.hypot(x2 - x1, z2 - z1), nx = (z2 - z1) / l * sg, nz = -(x2 - x1) / l * sg; soffits.push([(x1 + x2) / 2 - nx * .8, H - 2.6, (z1 + z2) / 2 - nz * .8, Math.atan2(nx, nz), l, 1.6]); } }
      else { const [front, back, dep, lv] = type === 'slot' ? [slotFront, balWin, 1.2, [1.15, 3.3]] : type === 'grid' ? [gridFront, ribWin, .45, [1.25, 3.15]] : [greenFront, grnWin, .6, [1.55, 3.1]];
        wall(Ls, sg, P0, YT, front, type === 'green' ? zl / Math.max(1, Math.round(zl / 4.15)) : type === 'grid' ? zl / Math.max(1, Math.round(zl / 2.9)) : zl, PF); recess(Ls, P0, YT, back, dep, 3.2); bands(Ls, dep, lv);
        if (type !== 'slot' && topN) { wall(Ls, sg, YT, YT + 3.2, topWin(type === 'green' ? 'chTopW' : 'chTopE', 5), zl / topN, 3.2); wall(Ls, sg, YT + 3.2, H, plainM, 4, 4); } else wall(Ls, sg, YT, H, plainM, 4, 4); } } };
  const WF = [FP[7], FP[8], FP[0]], EF = FP.slice(1, 7), NF = [FP[0], FP[1]], SF = [FP[6], FP[7]];
  const flip = Z => Z.map(([a, b, t]) => [1 - b, 1 - a, t]); // 사진은 북→남, 고리 순서는 남→북
  face(WF, flip([[0, .105, 'plain'], [.105, .194, 'slot'], [.194, .23, 'plain'], [.23, .266, 'slot'], [.266, .298, 'plain'], [.298, .702, 'green'], [.702, .736, 'light'], [.736, .768, 'core'], [.768, .786, 'plain'], [.786, .903, 'slot'], [.903, 1, 'plain']]), 10);
  face(EF, [[0, .102, 'plain'], [.102, .192, 'slot'], [.192, .261, 'plain'], [.261, .712, 'grid'], [.712, .74, 'plain'], [.74, .772, 'core'], [.772, .807, 'plain'], [.807, .902, 'slot'], [.902, 1, 'plain']], 8);
  for (const L of [NF, SF]) face(L, [[0, .2, 'plain'], [.2, .8, 'slot'], [.8, 1, 'plain']], 0);
  { const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), soffM, soffits.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0); soffits.forEach(([x, y, z, r, l, d], k) => { Q.setFromAxisAngle(Yv, r); M4.compose(new THREE.Vector3(x, G + y, z), Q, new THREE.Vector3(l, .08, d)); im.setMatrixAt(k, M4); }); grp.add(im); }
  // ── 1층(0~7.4m): 2.4m 들어간 유리 로비 + 기둥 + 처마 밑면
  const FI = kgOffsetPoly(FP, -2.4), fsg = fkPolyOrient(FI); const lobby = nmat('chLobby', 256, 160, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe7c4'; g.fillRect(6, h * .3, w - 12, h * .66); return; } g.fillStyle = '#2d3337'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, h * .3, 0, h); gr.addColorStop(0, '#6d7d86'); gr.addColorStop(1, '#3a454c'); g.fillStyle = gr; g.fillRect(6, h * .3, w - 12, h * .66); g.fillStyle = '#9aa2a6'; for (let x = 0; x < w; x += 64) g.fillRect(x, h * .3, 4, h * .7); g.fillStyle = '#8f9497'; g.fillRect(0, h * .26, w, 5); }, .3, .3);
  wall(FI.concat([FI[0]]), fsg, 0, P0, lobby, 6, P0);
  { const tris = triPoly([FP, FI]); const m = meshFromTris(tris, new THREE.MeshStandardMaterial({ color: 0xb6b3ae, roughness: .9, side: THREE.DoubleSide }), 4, G + P0 - .02); grp.add(m); }
  wall(FP.concat([FP[0]]), sg, P0 - .9, P0, plainM, 4, .9);
  { const cols = []; for (let i = 0; i < FP.length; i++) { const [x1, z1] = FP[i], [x2, z2] = FP[(i + 1) % FP.length], l = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * sg, nz = -ux * sg, n = Math.max(1, Math.round(l / 7.2)); for (let k = 1; k < n; k++) cols.push([x1 + ux * l * k / n - nx * .8, z1 + uz * l * k / n - nz * .8]); }
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, P0, 1.0), new THREE.MeshStandardMaterial({ color: 0xc3c0bb, roughness: .85 }), cols.length), M4 = new THREE.Matrix4(); cols.forEach(([x, z], k) => { M4.makeTranslation(x, G + P0 / 2, z); im.setMatrixAt(k, M4); }); im.castShadow = true; grp.add(im); }
  // ── 지붕 + 파라펫 + 옥상 띠(PLATEAU 65·66m)
  const roofM = new THREE.MeshStandardMaterial({ color: 0x9d9b97, roughness: .9 }); kgFlat(grp, FP, roofM, H - .3, 6);
  wall(FP.concat([FP[0]]), sg, H, H + .7, new THREE.MeshStandardMaterial({ color: 0xc4c1bc, roughness: .8, side: THREE.DoubleSide }), 4, 1);
  for (const [Pp, h] of [[[[442.9, -93.1], [481.3, -104.6], [484.4, -96.6], [444.2, -85.4]], 65], [[[425.7, -160.2], [431.1, -139.4], [467.1, -149.4], [461.0, -170.5]], 65], [[[419.8, -177.0], [455.9, -188.2], [458.1, -180.6], [422.1, -170.6]], 66], [[[435.6, -122.5], [472.0, -132.5], [475.7, -119.4], [438.8, -110.2]], 66]]) slab(kgOffsetPoly(Pp, -.6), H - .3, h, mat(T('chRoofBox', 128, 64, (g, w, h2) => { g.fillStyle = '#b2afaa'; g.fillRect(0, 0, w, h2); g.fillStyle = 'rgba(60,60,60,.25)'; for (let x = 0; x < w; x += 8) g.fillRect(x, 0, 2, h2); }), .85));
  collide(FP, 0, H);
  // ── 서쪽 저층부(PLATEAU 11·12m, OSM 건물): 회색 벽 + 1층 유리
  { const BK = [[468.9, -142.9], [461.9, -167.2], [473.5, -170.5], [480.5, -146.2]], bs = fkPolyOrient(BK), R = BK.concat([BK[0]]); wall(R, bs, 0, 4.6, lobby, 6, 4.6); wall(R, bs, 4.6, 11, plainM, 4, 4); kgFlat(grp, BK, roofM, 11, 6); wall(R, bs, 11, 11.6, new THREE.MeshStandardMaterial({ color: 0xc4c1bc, roughness: .8, side: THREE.DoubleSide }), 4, 1); slab(kgOffsetPoly(BK, -3), 11, 12, plainM); collide(BK, 0, 11); }
  // ── 동쪽 현관 차양(OSM 건물 w738812925 = 東玄関庇): 높이는 사진 없음 → 2층 바닥 아래 6.2m
  { const EP = [[432.6, -134.6], [432.1, -127.6], [426.5, -128.5], [426.9, -134.2], [420.2, -156.3], [417.3, -160.1], [421.3, -165.1], [425.9, -161.1]]; slab(EP, 5.6, 6.3, new THREE.MeshStandardMaterial({ color: 0xc9c6c1, roughness: .8 }));
    for (const [x, z] of [[427.6, -133.2], [425.0, -142], [422.6, -150.5], [420.4, -158.8]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, 5.6, 10), new THREE.MeshStandardMaterial({ color: 0xbdbab5 })); c.position.set(x, G + 2.8, z); grp.add(c); } }

  // ════ 西側ふれあい広場(OSM w210412519) — 광장 좌표계: 서면 북끝(484.4,-96.6)에서 남쪽 s, 바깥(서쪽) t
  const d = [-.295, -.955], n = [.955, -.295], LP = (s, t) => [484.4 + d[0] * s + n[0] * t, -96.6 + d[1] * s + n[1] * t], rotN = Math.atan2(n[0], n[1]);
  const boxL = (s0, s1, t0, t1, y0, y1, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(s1 - s0, y1 - y0, t1 - t0), m), c = LP((s0 + s1) / 2, (t0 + t1) / 2); b.position.set(c[0], G + (y0 + y1) / 2, c[1]); b.rotation.y = rotN; b.castShadow = b.receiveShadow = true; grp.add(b); return b; };
  const paveT = T('chPave', 256, 256, (g, w, h) => { g.fillStyle = '#c9c2b6'; g.fillRect(0, 0, w, h); const R = rng(5); for (let y = 0; y < h; y += 32) for (let x = 0; x < w; x += 64) { g.fillStyle = `rgba(${R() < .5 ? '90,80,70' : '255,250,240'},${(R() * .12).toFixed(2)})`; g.fillRect(x + ((y / 32) % 2) * 32, y, 62, 30); } g.fillStyle = 'rgba(90,85,78,.35)'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 1.5); });
  const paveM = mat(paveT, .85, 0, HERO_GROUND_PO), stoneM = new THREE.MeshStandardMaterial({ color: 0xb9b3a9, roughness: .85 }); // 바닥: OSM 광장 포장(시청 서쪽 광장 area)이 바로 밑에 깔려 있어 멀어지면 그쪽이 비쳐 보였음 → 항상 이쪽이 이기게
  const SITE = [[543.8, -115.1], [542.1, -111.0], [438.7, -82.4], [435.0, -84.5], [403.4, -202.2], [405.7, -206.2], [509.1, -234.5], [512.4, -232.3]];
  { const tris = triPoly([SITE, kgOffsetPoly(FP, .1)]); const m = meshFromTris(tris, paveM, 4, G + .06); m.receiveShadow = true; grp.add(m); }
  // 광장 본체: 길보다 0.55m 높은 단(스트리트뷰: 횡단보도 앞 계단으로 올라감), 그 위 잔디 두 판 + 산울타리, 가운데 포장 축
  const PZ = [[483.2, -135.3], [512.5, -143.3], [527.7, -147.5], [513.4, -198.5], [469.0, -186.7]];
  { // 단 윗면: 예전엔 단 윗면(1m 무늬)과 1cm 위 포장판(4m 무늬)이 겹쳐, 가까이선 포장판·멀리선 단 윗면이 보여 무늬가 바뀌었음 → 윗면 하나만, 무늬 크기 통일
    const pt = paveM.map.clone(); pt.repeat.set(.25, .25); pt.needsUpdate = true; const capM = paveM.clone(); capM.map = pt;
    slab(PZ, 0, .55, [capM, stoneM]); collide(PZ, 0, .55); }
  const grassM = mat(T('chGrass', 128, 128, (g, w, h) => { g.fillStyle = '#6d9a45'; g.fillRect(0, 0, w, h); const R = rng(6); for (let i = 0; i < 900; i++) { g.fillStyle = ['#5d8a3a', '#7aa851', '#668f40'][i % 3]; g.fillRect(R() * w, R() * h, 1.5, 3); } }), .95), hedgeM = mat(T('chHedge', 128, 64, (g, w, h) => { g.fillStyle = '#2f5a2a'; g.fillRect(0, 0, w, h); const R = rng(7); for (let i = 0; i < 500; i++) { g.fillStyle = ['#244a21', '#3d6b33', '#4a7a3b'][i % 3]; g.beginPath(); g.arc(R() * w, R() * h, 1 + R() * 2, 0, 7); g.fill(); } }), .95);
  for (const [s0, s1] of [[39, 55.5], [68.5, 87]]) { const LW = [LP(s0, 15), LP(s1, 15), LP(s1, 52.5), LP(s0, 52.5)]; kgFlat(grp, LW, grassM, .6, 3); const ls = fkPolyOrient(LW); wall(LW.concat([LW[0]]), ls, .55, .72, new THREE.MeshStandardMaterial({ color: 0xa9a399, roughness: .85 }), 2, 1, .02); boxL(s0 + .5, s1 - .5, 51.2, 52.4, .55, 1.4, hedgeM); }
  for (let k = 0; k < 3; k++) boxL(55.5, 68.5, 57.4, 57.4 + .45 * (3 - k), 0, .55 * (k + 1) / 3, stoneM);
  // 광장 이름 돌(광장 남서 모서리, 길 쪽)
  { const c = document.createElement('canvas'); c.width = 512; c.height = 160; const g = c.getContext('2d'); g.fillStyle = '#4a4d4f'; g.fillRect(0, 0, 512, 160); g.fillStyle = '#f2f1ec'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 40px ${CC_JP_FONT}`; g.fillText('福岡市役所', 256, 52); g.font = `700 50px ${CC_JP_FONT}`; g.fillText('西側ふれあい広場', 256, 112);
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const sm = new THREE.MeshStandardMaterial({ color: 0x4a4d4f, roughness: .6 }), fm = new THREE.MeshStandardMaterial({ map: tx, roughness: .6 });
    const st = new THREE.Mesh(new THREE.BoxGeometry(2.6, .9, .45), [sm, sm, sm, sm, fm, sm]), c0 = LP(85, 60); st.position.set(c0[0], G + .45, c0[1]); st.rotation.y = rotN; grp.add(st); collide([LP(83.6, 59.6), LP(86.4, 59.6), LP(86.4, 60.4), LP(83.6, 60.4)], 0, .9); }
  // 북서: 흰 곡면 무대 지붕(PLATEAU 4m 조각, Commons 2025.11 7층 사진) + 상점 건물(OSM building=retail, 4m)
  { const N = 10, pos = [], s0 = 10.4, s1 = 34.6, t0 = -.2, t1 = 7.8; for (let i = 0; i < N; i++) { const f0 = i / N, f1 = (i + 1) / N, y = f => 3.4 + 1.3 * Math.sin(Math.PI * f), a0 = LP(s0, t0 + (t1 - t0) * f0), b0 = LP(s1, t0 + (t1 - t0) * f0), a1 = LP(s0, t0 + (t1 - t0) * f1), b1 = LP(s1, t0 + (t1 - t0) * f1); pos.push(a0[0], y(f0), a0[1], b0[0], y(f0), b0[1], b1[0], y(f1), b1[1], a0[0], y(f0), a0[1], b1[0], y(f1), b1[1], a1[0], y(f1), a1[1]); }
    const gm = new THREE.BufferGeometry(); gm.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((v, k) => k % 3 === 1 ? v + G : v), 3)); gm.computeVertexNormals(); const roof = new THREE.Mesh(gm, new THREE.MeshStandardMaterial({ color: 0xf2f2ef, roughness: .5, side: THREE.DoubleSide })); roof.castShadow = true; grp.add(roof);
    for (let s = s0 + .4; s <= s1; s += 6) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.12, .12, 3.4, 8), new THREE.MeshStandardMaterial({ color: 0xdcdcd8, metalness: .4 })), p = LP(s, t1 - .2); c.position.set(p[0], G + 1.7, p[1]); grp.add(c); }
    boxL(s0 + 1, s1 - 1, .4, 6.6, 0, .9, stoneM); collide([LP(s0 + 1, .4), LP(s1 - 1, .4), LP(s1 - 1, 6.6), LP(s0 + 1, 6.6)], 0, .9); }
  { const KB = [LP(6, 10.6), LP(30, 10.6), LP(30, 16.6), LP(6, 16.6)], ks = fkPolyOrient(KB), R = KB.concat([KB[0]]); wall(R, ks, 0, 3.2, lobby, 6, 3.2); wall(R, ks, 3.2, 4.0, plainM, 4, 1); kgFlat(grp, KB, roofM, 4.0, 4); collide(KB, 0, 4); }
  // 남쪽: 지하 환기탑(PLATEAU 4m·3m 조각) — 회색 루버
  { const louv = mat(T('chLouv', 128, 128, (g, w, h) => { g.fillStyle = '#9c9a96'; g.fillRect(0, 0, w, h); g.fillStyle = '#6d6c69'; for (let y = 8; y < h - 8; y += 8) g.fillRect(6, y, w - 12, 4); }), .8);
    for (const [s0, s1, t0, t1, hh] of [[91.5, 98, 23.8, 29.6, 4], [100.5, 116, 9.8, 15.2, 3]]) { const VB = [LP(s0, t0), LP(s1, t0), LP(s1, t1), LP(s0, t1)], vs = fkPolyOrient(VB); wall(VB.concat([VB[0]]), vs, 0, hh, louv, 2.5, hh); kgFlat(grp, VB, roofM, hh, 3); collide(VB, 0, hh); } }
  // 지하철 天神駅 출입구 유리 상자(PLATEAU 4m 조각, 스트리트뷰 2026.8 왼쪽): 흰 틀 + 연녹색 유리, 평지붕
  { const s0 = 98.5, s1 = 108.5, t0 = 55.2, t1 = 63, GB = [LP(s0, t0), LP(s1, t0), LP(s1, t1), LP(s0, t1)], gs = fkPolyOrient(GB);
    wall(GB.concat([GB[0]]), gs, 0, 3.3, new THREE.MeshStandardMaterial({ color: 0xa8cfc2, roughness: .08, metalness: .2, transparent: true, opacity: .45, depthWrite: false, side: THREE.DoubleSide }), 3, 3.3);
    slab(kgOffsetPoly(GB, .25), 3.3, 3.75, new THREE.MeshStandardMaterial({ color: 0xe9e9e6, roughness: .6 }));
    const fr = new THREE.MeshStandardMaterial({ color: 0xeeeeeb, roughness: .5 }); for (const s of [s0, (s0 + s1) / 2, s1]) for (const t of [t0, t1]) { const c = LP(s, t), b = new THREE.Mesh(new THREE.BoxGeometry(.18, 3.3, .18), fr); b.position.set(c[0], G + 1.65, c[1]); grp.add(b); } collide(GB, 0, 3.6); }
}

function buildTenjinDaimaru() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'TenjinDaimaru'; scene.add(grp);
  const T = (k, w, h, d) => kgTex(k, d, w, h), mat = (t, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ map: t, roughness: r, metalness: m }, o));
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  const mRoof = new THREE.MeshStandardMaterial({ color: 0x8f8d88, roughness: .9 });
  // 폴리라인 벽: u = 길이/us, v = (y-y0)/vs, 바깥에서 볼 때 u가 오른쪽으로 커짐
  const wall = (L, sg, y0, y1, m, us, vs, off = 0) => { const pos = [], uv = [], nrm = []; let acc = 0;
    for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .05) continue; const nx = (z2 - z1) / l * sg, nz = -(x2 - x1) / l * sg, a = [x1 + nx * off, z1 + nz * off], b = [x2 + nx * off, z2 + nz * off], fu = u => sg > 0 ? -u : u, u0 = fu(acc / us), u1 = fu((acc + l) / us), v1 = (y1 - y0) / vs;
      if (sg < 0) { pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]); uv.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1); }
      else { pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1], a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]); uv.push(u0, 0, u1, v1, u1, 0, u0, 0, u0, v1, u1, v1); }
      for (let k = 0; k < 6; k++) nrm.push(nx, 0, nz); acc += l; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); const ms = new THREE.Mesh(g, m); ms.position.y = G; ms.castShadow = ms.receiveShadow = true; grp.add(ms); return ms; };
  const nightTex = (key, w, h, draw) => [T(key, w, h, (g, W, H) => draw(g, W, H, false)), T(key + 'E', w, h, (g, W, H) => draw(g, W, H, true))];
  const nmat = (key, w, h, draw, r = .7, m = 0) => { const [t, e] = nightTex(key, w, h, draw); return night(new THREE.MeshStandardMaterial({ map: t, emissiveMap: e, emissive: 0xffffff, emissiveIntensity: 0, roughness: r, metalness: m })); };
  const tileBg = (g, w, h, c, jx, jy) => { g.fillStyle = c; g.fillRect(0, 0, w, h); const R = rng(w * 7 + h); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.035)`; g.fillRect(R() * w, R() * h, 3 + R() * 10, 2 + R() * 6); } g.fillStyle = 'rgba(40,20,10,.22)'; for (let x = 0; x < w; x += jx) g.fillRect(x, 0, 1.5, h); for (let y = 0; y < h; y += jy) g.fillRect(0, y, w, 1); };
  const shop = (key, frame) => nmat(key, 256, 160, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe6bf'; g.fillRect(8, h * .22, w - 16, h * .74); return; } g.fillStyle = frame; g.fillRect(0, 0, w, h); g.fillStyle = '#2a3036'; g.fillRect(8, h * .2, w - 16, h * .8); g.fillStyle = 'rgba(255,232,196,.38)'; g.fillRect(10, h * .24, w - 20, h * .74); g.fillStyle = frame; for (let x = 0; x < w; x += 64) g.fillRect(x, h * .2, 5, h * .8); }, .35, .2);

  // ════ 1) 大丸 本館 — Commons 사진 2장(2015·2017) 기준: 세로 줄눈 테라코타 패널, 아래(5~30m)는 막힌 벽, 30m·꼭대기에 깊게 파인 정사각 개구부 띠(로지아),
  //        그 사이 사무실 층은 좁고 긴 세로창 격자, 남면엔 넓은 가로창 한 줄 기둥, 남동 모서리 밝은 회색 금속 계단탑(쌍창) + 안테나
  const PH = [[516.6, -258.4], [504.8, -274.2], [451.3, -344.0], [465.1, -354.7], [467.5, -351.7], [465.5, -349.8], [470.3, -344.1], [485.9, -355.9], [535.7, -291.1], [527.4, -284.8], [518.4, -277.9], [525.1, -269.1], [527.9, -271.4], [530.1, -268.6]];
  const hsg = fkPolyOrient(PH), B = [457.7, -335.6], HP = 66.6;
  const O1 = [PH[6], PH[7], PH[8], PH[9], PH[10], PH[11], PH[12], PH[13]], O2 = [PH[0], PH[1], B]; // 테라코타 면(바깥 순서) — 북면 PH13→PH0 은 짙은 회색(아래)
  const GTL = [B, PH[2], PH[3], PH[4], PH[5], PH[6]], GT = [PH[2], PH[3], PH[4], PH[5], PH[6], B];
  const FS = [PH[6], PH[7]], FW = [PH[7], PH[8]], FR1 = [PH[8], PH[9], PH[10], PH[11], PH[12], PH[13]]; // 남면(짧은 면)·渡辺通り 서면(긴 면)·나머지
  { // 패널: 폭 0.8m 세로 줄눈 + 1.2m 가로 줄눈(약하게), 햇빛 받은 쪽 #b8583a / 그늘 #9c4329 사이
    const terra = '#b0522f', joints = (g, w, h, px, py) => { g.fillStyle = 'rgba(60,22,10,.30)'; for (let x = 0; x < w; x += px) g.fillRect(x, 0, 2, h); g.fillStyle = 'rgba(60,22,10,.12)'; for (let y = 0; y < h; y += py) g.fillRect(0, y, w, 1); };
    const grain = (g, w, h, s) => { const R = rng(s); for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,240,230'},.04)`; g.fillRect(R() * w, R() * h, 4 + R() * 14, 3 + R() * 8); } };
    // 막힌 벽 타일: 3.2m × 3.3m = 4패널 × 약 3줄
    const blank = mat(T('dmBlank', 256, 264, (g, w, h) => { g.fillStyle = terra; g.fillRect(0, 0, w, h); grain(g, w, h, 11); joints(g, w, h, 64, 96); }), .78);
    // 사무실 층(33.6~63.4, 9개 층 × 3.31m): 3.2m마다 좁은 세로창 0.9×1.9, 창틀 짙은 갈색, 유리는 푸른 회색 반사 / 밤엔 일부만 켜짐
    const office = nmat('dmOff2', 256, 264, (g, w, h, em) => { const wx = w / 2 - 36, wy = h * .2, ww = 72, wh = 152;
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); if (rng(w + h)() < .55) { g.fillStyle = '#ffe8c2'; g.fillRect(wx + 6, wy + 6, ww - 12, wh - 12); } return; }
      g.fillStyle = terra; g.fillRect(0, 0, w, h); grain(g, w, h, 12); joints(g, w, h, 64, 96);
      g.fillStyle = '#4a2a1e'; g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6); const gr = g.createLinearGradient(0, wy, 0, wy + wh); gr.addColorStop(0, '#8fa4b2'); gr.addColorStop(.55, '#5a6c78'); gr.addColorStop(1, '#3a4650'); g.fillStyle = gr; g.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
      g.fillStyle = '#4a2a1e'; g.fillRect(wx + 4, wy + wh * .62, ww - 8, 4); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(wx - 3, wy + wh + 3, ww + 6, 5); });
    // 남면 사무실 층은 사진처럼 창이 듬성듬성(3열, 일부 빠짐)
    const officeS = nmat('dmOffS', 256, 264, (g, w, h, em) => { const wx = w / 2 - 34, wy = h * .2, ww = 68, wh = 120;
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe8c2'; g.fillRect(wx + 6, wy + 6, ww - 12, wh - 12); return; }
      g.fillStyle = terra; g.fillRect(0, 0, w, h); grain(g, w, h, 13); joints(g, w, h, 64, 96); g.fillStyle = '#3a2219'; g.fillRect(wx, wy, ww, wh); g.fillStyle = '#56636d'; g.fillRect(wx + 5, wy + 5, ww - 10, wh - 10); });
    // 띠 바로 아래 작은 정사각창 한 줄(27.4~30m, 서면 사진 2)
    const squares = nmat('dmSq', 128, 132, (g, w, h, em) => { const s = 54; if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe8c2'; g.fillRect(w / 2 - s / 2 + 5, 30, s - 10, s - 10); return; } g.fillStyle = terra; g.fillRect(0, 0, w, h); grain(g, w, h, 14); joints(g, w, h, 64, 132); g.fillStyle = '#2b2422'; g.fillRect(w / 2 - s / 2, 25, s, s); g.fillStyle = '#4d5a63'; g.fillRect(w / 2 - s / 2 + 5, 30, s - 10, s - 10); });
    // 남면 넓은 가로창 기둥(계단·엘리베이터 홀): 3.4×1.8m, 4.9m마다 — 별도 판
    const shopM = shop('dmShop2', '#3b2a22');
    // ── 면별 벽
    wall(O1, hsg, 0, 5.2, shopM, 6, 5.2); wall([PH[1], B], hsg, 0, 5.2, shopM, 6, 5.2);
    wall(FW, hsg, 5.2, 27.4, blank, 3.2, 3.3); wall(FW, hsg, 27.4, 30.0, squares, 1.6, 2.6);
    wall(FS, hsg, 5.2, 30.0, blank, 3.2, 3.3); wall(FR1, hsg, 5.2, 30.0, blank, 3.2, 3.3); wall([PH[0], PH[1]], hsg, 21.5, 30.0, blank, 3.2, 3.3); wall([PH[1], B], hsg, 21.0, 30.0, blank, 3.2, 3.3);
    wall(FW, hsg, 33.6, 63.4, office, 3.2, 29.8 / 9); wall(FR1, hsg, 33.6, 63.4, office, 3.2, 29.8 / 9); wall(O2, hsg, 33.6, 63.4, office, 3.2, 29.8 / 9); wall(FS, hsg, 33.6, 63.4, officeS, 19.6 / 4, 29.8 / 9);
    // ── 로지아 띠(30.0~33.6, 63.4~66.6): 0.9m 들어간 검은 안벽 + 2.2m 간격 테라코타 기둥 + 위아래 테두리 → 사진의 '정사각 구멍 줄'
    const plain = mat(T('dmPlain2', 128, 128, (g, w, h) => { g.fillStyle = terra; g.fillRect(0, 0, w, h); grain(g, w, h, 15); joints(g, w, h, 64, 128); }), .78);
    const inner = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 1 }), reveal = new THREE.MeshStandardMaterial({ color: 0x8a3c24, roughness: .85 });
    const piers = [], DEP = .95;
    const loggia = (y0, y1, sill, lint, O) => { wall(O, hsg, y0, y0 + sill, plain, 3.2, 3.2); wall(O, hsg, y1 - lint, y1, plain, 3.2, 3.2); wall(O, hsg, y0 + sill, y1 - lint, inner, 3, 3, -DEP);
      const pos = []; for (let i = 0; i + 1 < O.length; i++) { const [x1, z1] = O[i], [x2, z2] = O[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .5) continue; const ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * hsg, nz = -ux * hsg;
        for (const y of [y0 + sill, y1 - lint]) pos.push(x1, y, z1, x2, y, z2, x2 - nx * DEP, y, z2 - nz * DEP, x1, y, z1, x2 - nx * DEP, y, z2 - nz * DEP, x1 - nx * DEP, y, z1 - nz * DEP);
        const n = Math.max(1, Math.round(l / 2.2)); for (let k = 0; k <= n; k++) { const t = k / n * l; piers.push([x1 + ux * t - nx * DEP / 2, (y0 + sill + y1 - lint) / 2, z1 + uz * t - nz * DEP / 2, Math.atan2(ux, uz), y1 - lint - y0 - sill]); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((v, k) => k % 3 === 1 ? v + G : v), 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x7a3420, roughness: .9, side: THREE.DoubleSide })); grp.add(m); };
    for (const O of [O1, O2]) { loggia(30.0, 33.6, .45, .65, O); loggia(63.4, HP, .3, .55, O); }
    // ── 북쪽 끝(市役所 쪽) 북면 PH13→PH0: 스트리트뷰 2026.8(시청 광장에서 남쪽) — 땅부터 꼭대기까지 짙은 회색 금속 패널, 가운데 세로 한 줄 쌍창(층마다 2개),
    //    동쪽 모서리에 밝은 회색 띠(크림 기단 위~꼭대기), 1층 어두운 출입구 / 동면(PH0→PH1, パサージュ 북쪽 입구 옆)은 0~21.5m 크림 고전 기단(벽기둥·작은 창 2줄·세로 배너 2개·코니스)
    { const a = PH[13], b = PH[0], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, nx = uz * hsg, nz = -ux * hsg;
      const dkM = mat(T('dmDark', 256, 256, (g, w, h) => { g.fillStyle = '#3f4146'; g.fillRect(0, 0, w, h); const R = rng(41); for (let x = 0; x < w; x += 8) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},${(R() * .05).toFixed(3)})`; g.fillRect(x, 0, 8, h); } g.fillStyle = 'rgba(0,0,0,.28)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 2, h); g.fillStyle = 'rgba(0,0,0,.14)'; for (let y = 0; y < h; y += 85) g.fillRect(0, y, w, 1); }), .55, .25);
      wall([a, b], hsg, 4.6, HP, dkM, 3.2, 3.2); wall([a, b], hsg, 0, 4.6, shopM, 6, 4.6);
      const capM = new THREE.MeshStandardMaterial({ color: 0x55575c, roughness: .5, metalness: .3 }); wall([a, b], hsg, HP - .25, HP + .3, capM, 3, 1, .05);
      const wTex = T('dmNWin', 64, 96, (g, w, h) => { g.fillStyle = '#2b2d30'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, w * .7, h); gr.addColorStop(0, '#6b7c86'); gr.addColorStop(.45, '#2c363c'); gr.addColorStop(1, '#1b2227'); g.fillStyle = gr; g.fillRect(5, 5, w - 10, h - 10); g.fillStyle = '#2b2d30'; g.fillRect(5, h * .58, w - 10, 3); g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(5, 5, w - 10, 6); g.fillRect(5, 5, 5, h - 10); });
      const wM = night(new THREE.MeshStandardMaterial({ map: wTex, roughness: .3, metalness: .3, emissive: 0xffe6c0, emissiveIntensity: 0 })), wins = [], cx = a[0] + ux * l * .5, cz = a[1] + uz * l * .5;
      for (let y = 9.6; y < 64; y += 29.8 / 9 * 1.0) for (const o of [-.8, .8]) wins.push([cx + ux * o + nx * .05, G + y, cz + uz * o + nz * .05]);
      { const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.0, 1.45), wM, wins.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(nx, nz)); wins.forEach(([x, y, z], k) => { M4.compose(new THREE.Vector3(x, y, z), Q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(k, M4); }); grp.add(im); }
      // 동쪽 모서리 밝은 회색 띠(동면 쪽 1.4m)
      const c = PH[0], d = PH[1], ld = Math.hypot(d[0] - c[0], d[1] - c[1]), dx = (d[0] - c[0]) / ld, dz = (d[1] - c[1]) / ld;
      wall([c, [c[0] + dx * 1.4, c[1] + dz * 1.4]], hsg, 21.5, HP + .3, new THREE.MeshStandardMaterial({ color: 0x9d9fa3, roughness: .5, metalness: .25 }), 1.4, 3, .06);
      // 크림 고전 기단(PH0→PH1 전체 폭 하나의 그림): 1층 어두운 가게 유리, 4개 벽기둥, 가운데 두 칸에 세로 배너, 위쪽 작은 창 2줄, 맨 위 코니스
      const creamTex = T('dmCream2', 512, 560, (g, w, h) => { const Y = m => h * (1 - m / 21.5), X = f => w * f;
        g.fillStyle = '#cdc0a8'; g.fillRect(0, 0, w, h); const R = rng(91); for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(${R() < .5 ? '90,70,40' : '255,250,240'},.05)`; g.fillRect(R() * w, R() * h, 6 + R() * 10, 2 + R() * 4); }
        g.fillStyle = 'rgba(110,90,60,.35)'; for (let m = 4.6; m < 8.8; m += .7) g.fillRect(0, Y(m), w, 1.5); for (let m = 8.8; m < 20; m += 1.4) g.fillRect(0, Y(m), w, 1);
        g.fillStyle = '#232a30'; g.fillRect(0, Y(4.6), w, h - Y(4.6)); g.fillStyle = 'rgba(255,232,196,.22)'; for (let x = 8; x < w; x += 64) g.fillRect(x, Y(4.1), 52, Y(.3) - Y(4.1)); g.fillStyle = '#cfc4b0'; g.fillRect(0, Y(4.9), w, Y(4.6) - Y(4.9));
        const pil = [.03, .35, .65, .97]; for (const f of pil) { g.fillStyle = '#e4dbc9'; g.fillRect(X(f) - 13, Y(20.3), 26, Y(4.9) - Y(20.3)); g.fillStyle = 'rgba(80,60,40,.28)'; g.fillRect(X(f) + 11, Y(20.3), 3, Y(4.9) - Y(20.3)); g.fillStyle = '#e9e1d1'; g.fillRect(X(f) - 17, Y(20.6), 34, Y(20.0) - Y(20.6)); }
        for (const [f0, f1] of [[.03, .35], [.35, .65], [.65, .97]]) for (const m of [14.6, 17.4]) for (let k = 0; k < 3; k++) { const x = X(f0 + (f1 - f0) * (k + .5) / 3) - 9; g.fillStyle = '#5b5148'; g.fillRect(x - 2, Y(m + 1.7) - 2, 22, Y(m) - Y(m + 1.7) + 4); g.fillStyle = '#39444b'; g.fillRect(x, Y(m + 1.7), 18, Y(m) - Y(m + 1.7)); }
        for (const f of [.43, .57]) { g.fillStyle = '#cfd3d6'; g.fillRect(X(f) - 20, Y(13.6), 40, Y(5.6) - Y(13.6)); g.fillStyle = '#1e2f52'; g.fillRect(X(f) - 16, Y(13.3), 32, Y(5.9) - Y(13.3)); g.fillStyle = 'rgba(120,150,190,.35)'; g.fillRect(X(f) - 10, Y(12.2), 20, Y(7.2) - Y(12.2)); }
        g.fillStyle = '#e6decd'; g.fillRect(0, 0, w, Y(20.6)); g.fillStyle = 'rgba(80,60,40,.3)'; g.fillRect(0, Y(20.6), w, 2); for (let x = 0; x < w; x += 10) g.fillRect(x, Y(20.9), 5, 4); });
      wall([c, d], hsg, 0, 21.5, mat(creamTex, .8), ld, 21.5, .02);
      const cornM = new THREE.MeshStandardMaterial({ color: 0xe2d9c7, roughness: .75 }), rot = Math.atan2(dz * hsg, -dx * hsg), mx = (c[0] + d[0]) / 2, mz = (c[1] + d[1]) / 2, ox = dz * hsg, oz = -dx * hsg;
      for (const [y, hh, dp] of [[21.15, .7, .9], [4.75, .3, .45]]) { const bx = new THREE.Mesh(new THREE.BoxGeometry(ld + .4, hh, dp), cornM); bx.position.set(mx + ox * dp / 2, G + y, mz + oz * dp / 2); bx.rotation.y = rot; bx.castShadow = true; grp.add(bx); }
      // パサージュ 안쪽 本館 동면(PH1→B, 5.2~21m): 밝은 큰 타일 벽 + 큰 어두운 전광판 + 초록 돌출 간판(스트리트뷰 2019.10)
      const pasM = mat(T('dmPas', 256, 256, (g, w, h) => { g.fillStyle = '#d9d6cf'; g.fillRect(0, 0, w, h); const R = rng(93); for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.04)`; g.fillRect(R() * w, R() * h, 10, 5); } g.fillStyle = 'rgba(90,90,90,.35)'; for (let y = 0; y < h; y += 43) g.fillRect(0, y, w, 2); for (let y = 0, r = 0; y < h; y += 43, r++) for (let x = (r % 2) * 43; x < w; x += 86) g.fillRect(x, y, 2, 43); }), .6);
      const e = PH[1], f = B, le = Math.hypot(f[0] - e[0], f[1] - e[1]), ex = (f[0] - e[0]) / le, ez = (f[1] - e[1]) / le, enx = ez * hsg, enz = -ex * hsg;
      wall([e, f], hsg, 5.2, 21.0, pasM, 3.6, 3.6);
      { const sb = new THREE.Mesh(new THREE.BoxGeometry(7.0, 5.6, .35), new THREE.MeshStandardMaterial({ color: 0x1b2026, roughness: .3, metalness: .4 })); sb.position.set(e[0] + ex * 6.5 + enx * .2, G + 13.6, e[1] + ez * 6.5 + enz * .2); sb.rotation.y = Math.atan2(enx, enz); grp.add(sb); }
      { const c2 = document.createElement('canvas'); c2.width = 256; c2.height = 160; const g2 = c2.getContext('2d'), tx2 = new THREE.CanvasTexture(c2); tx2.colorSpace = THREE.SRGBColorSpace; const pt = im => { g2.fillStyle = '#0f8060'; g2.fillRect(0, 0, 256, 160); g2.strokeStyle = '#e8f2ec'; g2.lineWidth = 5; g2.strokeRect(6, 6, 244, 148); if (im) { const t3 = document.createElement('canvas'); t3.width = im.width; t3.height = im.height; const g3 = t3.getContext('2d'); g3.drawImage(im, 0, 0); g3.globalCompositeOperation = 'source-in'; g3.fillStyle = '#f6f6f2'; g3.fillRect(0, 0, im.width, im.height); const k = Math.min(210 / im.width, 110 / im.height); g2.drawImage(t3, 128 - im.width * k / 2, 80 - im.height * k / 2, im.width * k, im.height * k); } tx2.needsUpdate = true; }; pt(null);
        const gm2 = new THREE.MeshStandardMaterial({ color: 0x0f8060 }), fm2 = new THREE.MeshStandardMaterial({ map: tx2 }), fl = new THREE.Mesh(new THREE.BoxGeometry(.25, 1.7, 2.6), [fm2, fm2, gm2, gm2, gm2, gm2]); fl.position.set(e[0] + ex * 3.2 + enx * 1.6, G + 9.6, e[1] + ez * 3.2 + enz * 1.6); fl.rotation.y = Math.atan2(enx, enz); grp.add(fl);
        let n2 = 0; const t2 = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.daimaru; if (im) return pt(im); if (++n2 < 40) setTimeout(t2, 800); }; t2(); } }
    { const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), reveal, piers.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0);
      piers.forEach(([x, y, z, a, h], k) => { Q.setFromAxisAngle(Yv, a); M4.compose(new THREE.Vector3(x, G + y, z), Q, new THREE.Vector3(DEP, h, .62)); im.setMatrixAt(k, M4); }); im.castShadow = true; grp.add(im); }
    // 지붕: 파라펫(0.3m 들여) + 옥상 바닥
    kgFlat(grp, PH, mRoof, HP - .25, 6); collide(PH, 0, HP);
    // ── 남면 가로창 기둥: 모서리(PH7)에서 35% 지점, 7.6~28m에 4.9m마다
    { const [x1, z1] = PH[7], [x2, z2] = PH[6], l = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = -uz * hsg, nz = ux * hsg, c = .35 * l;
      const wm = night(new THREE.MeshStandardMaterial({ map: T('dmWide', 128, 64, (g, w, h) => { g.fillStyle = '#3a2219'; g.fillRect(0, 0, w, h); g.fillStyle = '#5d6d78'; g.fillRect(5, 5, w - 10, h - 10); g.fillStyle = '#3a2219'; for (const x of [w / 3, 2 * w / 3]) g.fillRect(x - 2, 5, 4, h - 10); }), roughness: .35, metalness: .2, emissive: 0xffe6c0, emissiveIntensity: 0 }));
      const wg = new THREE.PlaneGeometry(3.4, 1.8); for (let y = 7.8; y < 28; y += 4.9) { const m = new THREE.Mesh(wg, wm); m.position.set(x1 + ux * c + nx * .06, G + y, z1 + uz * c + nz * .06); m.rotation.y = Math.atan2(nx, nz); grp.add(m); } }
    // ── 남동 계단탑(스트리트뷰 2024.8·2025.1): 밝은 회색 금속 패널(세로 줄눈 1.2m), 층마다 작은 창 2개가 한 쌍으로 면 가운데 한 줄, 본체보다 3.4m 높고 안테나
    //    본관 경계면(PH6→B)은 그대로 두고 바깥 면만 0.5m 내밀어 닫힌 입체로 만듦 → 모서리 틈 없음
    const GTP = 70.0, GTo = kgOffsetPoly(GT, [.5, .5, .5, .5, 0, .5]), gsg = fkPolyOrient(GTo);
    const greyM = mat(T('dmGrey4', 256, 256, (g, w, h) => { const R = rng(31); g.fillStyle = '#8b8c89'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 4) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},${(R() * .035).toFixed(3)})`; g.fillRect(x, 0, 4, h); }
      g.fillStyle = 'rgba(40,40,40,.32)'; for (let x = 0; x < w; x += 85) g.fillRect(x, 0, 2, h); g.fillStyle = 'rgba(255,255,255,.18)'; for (let x = 2; x < w; x += 85) g.fillRect(x, 0, 1, h); g.fillStyle = 'rgba(40,40,40,.12)'; g.fillRect(0, 0, w, 1); }), .55, .25);
    wall(GTo.concat([GTo[0]]), gsg, 0, GTP, greyM, 3.6, 3.6); kgFlat(grp, GTo, new THREE.MeshStandardMaterial({ color: 0x8c8d8b, roughness: .8 }), GTP, 4);
    wall(GTo.concat([GTo[0]]), gsg, GTP, GTP + .45, new THREE.MeshStandardMaterial({ color: 0xb9bab7, roughness: .5, metalness: .3 }), 3, 1, .06); // 꼭대기 두겁
    { const winTex = T('dmGtWin2', 64, 96, (g, w, h) => { g.fillStyle = '#4a4d4f'; g.fillRect(0, 0, w, h); g.fillStyle = '#6e7173'; g.fillRect(2, 2, w - 4, h - 4); const gr = g.createLinearGradient(0, 0, w * .7, h); gr.addColorStop(0, '#5f707a'); gr.addColorStop(.45, '#2a343a'); gr.addColorStop(1, '#1c2327'); g.fillStyle = gr; g.fillRect(5, 5, w - 10, h - 10); g.fillStyle = '#6e7173'; g.fillRect(5, h * .6, w - 10, 3); g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(5, 5, w - 10, 6); g.fillRect(5, 5, 5, h - 10); });
      const mOff = new THREE.MeshStandardMaterial({ map: winTex, roughness: .25, metalness: .3 }), mOn = night(new THREE.MeshStandardMaterial({ map: winTex, roughness: .25, metalness: .3, emissive: 0xffe4b8, emissiveIntensity: 0 }));
      const on = [], off = [], sills = [], R = rng(77);
      for (const fi of [0, 3, 5]) { const [x1, z1] = GTo[fi], [x2, z2] = GTo[(fi + 1) % GTo.length], l = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * gsg, nz = -ux * gsg, cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
        for (let y = 8.2; y < GTP - 3; y += 3.3) for (const s of [-.62, .62]) { const p = [cx + ux * s + nx * .03, G + y, cz + uz * s + nz * .03, Math.atan2(nx, nz)]; (R() < .45 ? on : off).push(p); sills.push([cx + ux * s + nx * .09, G + y - .78, cz + uz * s + nz * .09, Math.atan2(nx, nz)]); }
        if (fi === 0) { const d = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 2.6), new THREE.MeshStandardMaterial({ color: 0x3d4144, roughness: .6, metalness: .4 })); d.position.set(cx + nx * .03, G + 1.3, cz + nz * .03); d.rotation.y = Math.atan2(nx, nz); grp.add(d); } }
      const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      const inst = (geo, m, arr) => { const im = new THREE.InstancedMesh(geo, m, arr.length); arr.forEach(([x, y, z, a], k) => { Q.setFromAxisAngle(Yv, a); M4.compose(new THREE.Vector3(x, y, z), Q, one); im.setMatrixAt(k, M4); }); grp.add(im); };
      const wg = new THREE.PlaneGeometry(.95, 1.4); inst(wg, mOff, off); inst(wg, mOn, on); inst(new THREE.BoxGeometry(1.08, .1, .16), new THREE.MeshStandardMaterial({ color: 0xc4c5c2, roughness: .5, metalness: .3 }), sills); }
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(.1, .18, 7, 6), new THREE.MeshStandardMaterial({ color: 0xd8dcdc, metalness: .5, roughness: .4 })); ant.position.set(461, G + GTP + 3.5, -344); grp.add(ant);
    // ── 서면(渡辺通り) 부착물: 공식 로고(약 21m) · 세로 초록 DAIMARU 판(사진 2017) · 흰 대형 전시 유리판(사진 2015·2017)
    const [x1, z1] = PH[7], [x2, z2] = PH[8], l = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * hsg, nz = -ux * hsg, at = (t, o) => [x1 + ux * l * t + nx * o, z1 + uz * l * t + nz * o];
    { let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.daimaru; if (!im) { if (++n < 40) setTimeout(t, 800); return; } const m = logo3D(im, { h: 3.2, recolorFrom: .17, dayEI: .25 }); const p = at(.62, .15); if (m) mountLogo(m, p[0], G + 21, p[1], nx, nz, grp); }; t(); }
    { const p = at(.8, .35), pan = new THREE.Mesh(new THREE.BoxGeometry(6.0, 20.5, .5), [0, 1, 2, 3, 4, 5].map(i => i === 4 || i === 5 ? night(new THREE.MeshStandardMaterial({ map: T('dmDisp', 64, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#f2f3f1'); gr.addColorStop(1, '#c9ced0'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.08)'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 1); }), roughness: .25, metalness: .1, emissive: 0xffffff, emissiveIntensity: 0 })) : new THREE.MeshStandardMaterial({ color: 0xbfc3c4, metalness: .6, roughness: .35 })));
      pan.position.set(p[0], G + 4.6 + 10.25, p[1]); pan.rotation.y = Math.atan2(nx, nz); grp.add(pan); }
    { const c = document.createElement('canvas'); c.width = 128; c.height = 1024; const g = c.getContext('2d'), tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const paint = im => { g.fillStyle = '#0d8a5c'; g.fillRect(0, 0, 128, 1024); if (im) { const k = 900 / im.width; g.save(); g.translate(64, 512); g.rotate(Math.PI / 2); const t2 = document.createElement('canvas'); t2.width = im.width; t2.height = im.height; const g2 = t2.getContext('2d'); g2.drawImage(im, 0, 0); g2.globalCompositeOperation = 'source-in'; g2.fillStyle = '#ffffff'; g2.fillRect(0, 0, im.width, im.height); g.drawImage(t2, -im.width * k / 2, -im.height * k / 2, im.width * k, im.height * k); g.restore(); } tex.needsUpdate = true; };
      paint(null); const p = at(.2, .3), sg = new THREE.Mesh(new THREE.BoxGeometry(1.5, 13.5, .4), [0, 1, 2, 3, 4, 5].map(i => i === 4 || i === 5 ? new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: .15 }) : new THREE.MeshStandardMaterial({ color: 0x0d8a5c })));
      sg.position.set(p[0], G + 13 + 6.75, p[1]); sg.rotation.y = Math.atan2(nx, nz); grp.add(sg);
      let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.daimaru; if (im) return paint(im); if (++n < 40) setTimeout(t, 800); }; t(); }
    // ── 1층 차양(서면·남면, 5.2m): 얇은 짙은 금속판
    { const L = [PH[6], PH[7], PH[8]], cm = new THREE.MeshStandardMaterial({ color: 0x2f2a27, metalness: .4, roughness: .5 }); for (let i = 0; i + 1 < L.length; i++) { const [ax, az] = L[i], [bx, bz] = L[i + 1], ll = Math.hypot(bx - ax, bz - az), vx = (bx - ax) / ll, vz = (bz - az) / ll, mx = uz, mz = -ux; const ex = vz * hsg, ez = -vx * hsg; const cn = new THREE.Mesh(new THREE.BoxGeometry(ll, .35, 1.6), cm); cn.position.set((ax + bx) / 2 + ex * .8, G + 5.3, (az + bz) / 2 + ez * .8); cn.rotation.y = -Math.atan2(vz, vx); grp.add(cn); } }
  }
  // 옛 GLB 다이마루 덩어리(world.tenjinHero 의 dai_atrium·daiA/B/E_*) — 이 함수 모델과 겹쳐 주황 상자가 엘가라를 덮던 원인 → 숨기고 충돌체 제거
  { let n = 0; const t = () => { const r = world.tenjinHero; if (!r) { if (++n < 7200) setTimeout(t, 500); return; } for (const o of r.children) if (/^dai/.test(o.name)) { o.visible = false; o.traverse(m => { const i = colliders.indexOf(m); if (i >= 0) colliders.splice(i, 1); }); } }; t(); }

  // ════ 2) エルガーラ — 스트리트뷰(国体道路, 2024.8) 기준 재제작
  //   기단(0~27m): 크림 석재 가로 줄눈 + 굵은 기둥 사이 2층 높이 검은 틀 쇼윈도, 그 위 작은 정사각창, 24m 코니스, 가운데 짙은 화강석 정문(DAIMARU)
  //   남동 모서리: 기단보다 2m 튀어나온 크림 덩어리(1층은 기둥만 남긴 필로티) + 그 위를 감싸며 0.8m 더 튀어나온 2층 높이 파란 유리 상자(흰 멀리언) + ELGALA 글자
  //   위: 분홍 타일 + 청록 정사각창(27~39, 탑 39~60), 동쪽 면은 흰 벽, 흰 날개벽은 39m에서 곡선으로 솟아 67m
  const E2 = [[383.2, -311.0], [436.2, -338.3], [439.0, -334.6], [455.8, -312.1], [436.5, -300.3], [438.8, -295.9], [410.1, -281.5], [389.6, -271.2], [384.1, -290.7], [391.6, -294.7], [384.1, -308.6]];
  const E1 = [[489.8, -268.5], [488.1, -267.3], [490.4, -263.8], [491.8, -264.2], [495.9, -250.1], [481.4, -245.5], [480.2, -249.8], [476.0, -246.9], [441.1, -290.9], [438.8, -295.9], [436.5, -300.3], [455.8, -312.1]];
  { const s2 = fkPolyOrient(E2), C = E2[0], uL = Math.hypot(E2[1][0] - C[0], E2[1][1] - C[1]), u = [(E2[1][0] - C[0]) / uL, (E2[1][1] - C[1]) / uL], v = [-u[1], u[0]];
    const P = (a, b) => [C[0] + a * u[0] + b * v[0], C[1] + a * u[1] + b * v[1]], ns = [-v[0], -v[1]], ne = [-u[0], -u[1]]; // 남면·동면 바깥 법선
    const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0);
    const slab = (Pp, y0, y1, m) => { const ms = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(Pp.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2), m); ms.position.y = G + y0; ms.castShadow = ms.receiveShadow = true; grp.add(ms); return ms; };
    const plane = (w, h, m, p, y, n, off = .03) => { const ms = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); ms.position.set(p[0] + n[0] * off, G + y, p[1] + n[1] * off); ms.rotation.y = Math.atan2(n[0], n[1]); grp.add(ms); return ms; };
    const boxAt = (w, h, d, m, p, y, n, off) => { const ms = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); ms.position.set(p[0] + n[0] * off, G + y, p[1] + n[1] * off); ms.rotation.y = Math.atan2(n[0], n[1]); ms.castShadow = true; grp.add(ms); return ms; };
    // ── 재질
    const cream = '#e4d9c6', rustDraw = (g, w, h, s) => { const R = rng(s); g.fillStyle = cream; g.fillRect(0, 0, w, h); for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(${R() < .5 ? '90,70,50' : '255,255,255'},.05)`; g.fillRect(R() * w, R() * h, 3 + R() * 12, 2 + R() * 5); } const st = h / 7; for (let y = 0; y < h; y += st) { g.fillStyle = 'rgba(110,88,62,.34)'; g.fillRect(0, y, w, 3); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, y + 3, w, 1); } g.fillStyle = 'rgba(110,88,62,.12)'; for (let x = 0; x < w; x += w / 2) g.fillRect(x, 0, 1, h); };
    const rustT = T('eg2Rust', 256, 256, (g, w, h) => rustDraw(g, w, h, 41)), rust = mat(rustT, .8);
    const rustWin = nmat('eg2RustW', 256, 512, (g, w, h, em) => { const x0 = w / 2 - 26, y0 = h * .42; if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); if (rng(w)() < .6) { g.fillStyle = '#ffe6c0'; g.fillRect(x0 + 6, y0 + 6, 40, 40); } return; } rustDraw(g, w, h / 2, 42); g.drawImage(g.canvas, 0, 0, w, h / 2, 0, h / 2, w, h / 2); g.fillStyle = '#5a5550'; g.fillRect(x0, y0, 52, 52); g.fillStyle = '#39444b'; g.fillRect(x0 + 6, y0 + 6, 40, 40); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x0 + 6, y0 + 6, 40, 6); });
    const rustM = (w, h) => { const t = rustT.clone(); t.needsUpdate = true; t.repeat.set(w / 4.2, h / 4.2); return new THREE.MeshStandardMaterial({ map: t, roughness: .8 }); };
    const granite = new THREE.MeshStandardMaterial({ color: 0x29302e, roughness: .35, metalness: .15 });
    const bayM = nmat('eg2Bay', 256, 640, (g, w, h, em) => { const fr = 16, rows = [[h * .09, h * .48], [h * .555, h * .985]]; // 위 2층 쇼윈도, 아래 1층 쇼윈도(텍스처 v: 위→아래)
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff1d6'; for (const [a, b] of rows) g.fillRect(fr, a + fr, w - 2 * fr, b - a - 2 * fr); return; }
      g.fillStyle = '#1d2022'; g.fillRect(0, 0, w, h); for (const [a, b] of rows) { const gr = g.createLinearGradient(0, a, 0, b); gr.addColorStop(0, '#6f7f87'); gr.addColorStop(.5, '#3a464c'); gr.addColorStop(1, '#4e5a5e'); g.fillStyle = gr; g.fillRect(fr, a + fr, w - 2 * fr, b - a - 2 * fr); }
      g.fillStyle = 'rgba(232,226,214,.55)'; g.fillRect(fr + 20, rows[1][0] + 60, w - 2 * fr - 40, rows[1][1] - rows[1][0] - 120); g.fillStyle = 'rgba(200,210,200,.35)'; g.fillRect(fr + 30, rows[0][0] + 50, w - 2 * fr - 60, rows[0][1] - rows[0][0] - 140);
      g.fillStyle = '#1d2022'; for (const [a, b] of rows) for (const x of [w / 3, 2 * w / 3]) g.fillRect(x - 5, a, 10, b - a); g.fillRect(0, h * .3, w, 8); g.fillRect(0, h * .78, w, 8); }, .3, .2);
    const sqM = nmat('eg2Sq', 64, 64, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe6c0'; g.fillRect(9, 9, w - 18, h - 18); return; } g.fillStyle = '#6a645c'; g.fillRect(0, 0, w, h); g.fillStyle = '#34414a'; g.fillRect(7, 7, w - 14, h - 14); g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(7, 7, w - 14, 10); });
    // 분홍 타일 + 청록 정사각창(가로 2.5m · 층고 3.2m): 창은 깊게 들어간 느낌(위·왼쪽 그늘, 아래 밝은 창턱), 흰 테두리 없음
    const pink = nmat('eg2Pink', 160, 204, (g, w, h, em) => { const ww = 80, wh = 82, x0 = (w - ww) / 2, y0 = 52;
      if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); if (rng(w * 3 + h)() < .55) { g.fillStyle = '#ffe9c6'; g.fillRect(x0 + 6, y0 + 6, ww - 12, wh - 12); } return; }
      const R = rng(51); g.fillStyle = '#cf978b'; g.fillRect(0, 0, w, h); for (let i = 0; i < 160; i++) { g.fillStyle = `rgba(${R() < .5 ? '120,60,50' : '255,235,230'},.05)`; g.fillRect(R() * w, R() * h, 3 + R() * 9, 2 + R() * 4); }
      g.fillStyle = 'rgba(120,70,60,.14)'; for (let y = 0; y < h; y += 17) g.fillRect(0, y, w, 1); for (let x = 0; x < w; x += 40) g.fillRect(x, 0, 1, h);
      g.fillStyle = '#8f5f56'; g.fillRect(x0 - 2, y0 - 2, ww + 4, wh + 4); const gr = g.createLinearGradient(x0, y0, x0 + ww, y0 + wh); gr.addColorStop(0, '#7fb8bb'); gr.addColorStop(.35, '#3f7d83'); gr.addColorStop(1, '#244c52'); g.fillStyle = gr; g.fillRect(x0 + 7, y0 + 7, ww - 7, wh - 7);
      g.fillStyle = 'rgba(60,30,25,.55)'; g.fillRect(x0, y0, ww, 7); g.fillRect(x0, y0, 7, wh); g.fillStyle = '#e7c6bc'; g.fillRect(x0 - 3, y0 + wh, ww + 6, 5); g.fillStyle = 'rgba(30,50,55,.6)'; g.fillRect(x0 + ww / 2 - 1, y0 + 7, 3, wh - 7); }, .7);
    const whiteW = nmat('eg2White', 128, 256, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); return; } g.fillStyle = '#eeebe4'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.07)'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 1); g.fillStyle = '#2f3438'; g.fillRect(w * .4, h * .36, w * .2, w * .2); });
    const whiteM = new THREE.MeshStandardMaterial({ color: 0xefede7, roughness: .55 });
    const gf = shop('eg2Shop', '#4c4540');

    // ── 기단 벽: 남면(国体道路)은 줄눈만(창·기둥은 아래에서 따로), 나머지 면은 1층 상점 + 작은 창
    wall([P(8.44, 0), E2[1]], s2, 0, 27, rust, 4.2, 4.2); /* 줄눈 석재 기단 남면은 a=8.44에서 끝(동쪽은 낮은 모서리 덩어리) */ const WTsw = [394.4, -296.3], WTnw = [404.1, -278.4]; // 흰 원통형 탑(PLATEAU 64m 부분) 서쪽 두 모서리 — 기단 벽은 탑 면과 겹치지 않게 끊음
    { const r1 = [E2[1], E2[2], E2[3], E2[4], E2[5], E2[6], WTnw]; wall(r1, s2, 0, 5.4, gf, 6, 5.4); wall(r1, s2, 5.4, 27, rustWin, 6.3, 8.4); } collide(E2, 0, 21);
    // 남면 기둥·쇼윈도: 서쪽 끝(E2[1])에서 동쪽 모서리 덩어리(a=14)까지 7칸, 가운데(4번째)가 정문
    const sP = s => P(uL - s, 0), piers = [], sq = [];
    const SE_ = uL - 8.44 - 1.2; for (let k = 0; k <= 7; k++) { const s = 1.5 + k * (SE_ - 1.5) / 7; piers.push(s); } const BW = (SE_ - 1.5) / 7 - 2.4; // 남면 전체(모서리까지) 7칸
    const pierM = rustM(2.4, 24.2); piers.forEach(s => { boxAt(2.4, 24.2, .4, pierM, sP(s), 12.1, ns, .2); sq.push([sP(s), 20.2, .42]); });
    for (let k = 0; k < 7; k++) { const s = (piers[k] + piers[k + 1]) / 2, p = sP(s); sq.push([p, 14.8, .03]);
      if (k === 3) { // 정문: 짙은 화강석 문틀(10m) + 원형 문장 + 유리문 + 공식 로고
        const door = new THREE.MeshStandardMaterial({ map: T('eg2Door', 256, 480, (g, w, h) => { g.fillStyle = '#2a312f'; g.fillRect(0, 0, w, h); const R = rng(8); for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(255,255,255,${(R() * .06).toFixed(3)})`; g.fillRect(R() * w, R() * h, 2, 2); } g.fillStyle = '#3a4341'; g.fillRect(26, 26, w - 52, h - 52); g.strokeStyle = '#8d9592'; g.lineWidth = 4; g.beginPath(); g.arc(w / 2, 96, 34, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(w / 2, 96, 22, 0, Math.PI * 2); g.stroke();
          g.fillStyle = '#5a4630'; g.fillRect(44, h - 180, w - 88, 154); const gr = g.createLinearGradient(0, h - 170, 0, h - 30); gr.addColorStop(0, '#7d8a8f'); gr.addColorStop(1, '#3d474b'); g.fillStyle = gr; for (const x of [52, w / 2 + 4]) g.fillRect(x, h - 172, w / 2 - 56, 140); g.fillStyle = 'rgba(255,236,200,.35)'; g.fillRect(56, h - 120, w - 112, 80); }), roughness: .3, metalness: .15 });
        const pb = boxAt(5.6, 10.0, .7, [granite, granite, granite, granite, door, granite], p, 5.0, ns, .35);
        for (let i = 0; i < 2; i++) boxAt(6.6 - i * .6, .16, 1.6 - i * .5, granite, p, .08 + i * .16, ns, .8 + 1.6 / 2 - i * .25);
        let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.daimaru; if (!im) { if (++n < 40) setTimeout(t, 800); return; } const m = logo3D(im, { h: .75, recolorFrom: .17, dayEI: .3 }); if (m) mountLogo(m, p[0] + ns[0] * .72, G + 4.6, p[1] + ns[1] * .72, ns[0], ns[1], grp); }; t(); continue; }
      plane(BW, 10.1, bayM, p, .9 + 10.1 / 2, ns); plane(BW, .9, granite, p, .45, ns); }
    { const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.3, 1.3), sqM, sq.length); sq.forEach(([p, y, o], k) => { Q.setFromAxisAngle(Yv, Math.atan2(ns[0], ns[1])); M4.compose(new THREE.Vector3(p[0] + ns[0] * o, G + y, p[1] + ns[1] * o), Q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(k, M4); }); grp.add(im); }
    // 코니스(24.2m)와 기단 윗선(27m) — 남면 서쪽 끝~모서리 덩어리
    { const CL = uL - 8.44, a0 = sP(0), a1 = sP(CL), mid = [(a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2]; boxAt(CL, .55, .9, whiteM, mid, 24.45, ns, .45); boxAt(CL, .35, .35, whiteM, mid, 27.15, ns, .17); }

    // ── 남동 모서리(스트리트뷰 2024.11 재확인): 기단 남면(줄눈 석재·분홍 탑)은 a=8.44(분홍 탑 남동 모서리)에서 직각으로 끝나고, 그 동쪽은 낮은 판넬 덩어리(0~21m, 모서리 직각)
    //    위에 유리층(21~27.6m)이 덩어리 면에서 0.8m 들어가 얹힘 — 흰 탑 남면에서 동쪽 면과 나란히 내려오다 약 120°로 꺾여 기단 끝(a=8.44) 안쪽까지. 유리층 위는 덮는 것 없이 열려 있고 분홍 탑은 그 뒤로 물러나 있음
    const panelM = mat(T('eg2Panel', 256, 256, (g, w, h) => { const R = rng(61); g.fillStyle = '#dcd5ca'; g.fillRect(0, 0, w, h); for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${R() < .5 ? '90,80,70' : '255,255,255'},.04)`; g.fillRect(R() * w, R() * h, 4 + R() * 12, 2 + R() * 6); } g.fillStyle = 'rgba(95,85,72,.32)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 2); for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 2, h); }), .7);
    const CA = 8.44, BY = 21.0, GY = 27.6, CBK = [E2[0], P(CA, 0), P(CA, 18.2), E2[9], E2[10]], cks = fkPolyOrient(CBK);
    wall([E2[0], P(CA, 0)], s2, 0, 5.4, gf, 6, 5.4); wall([E2[0], P(CA, 0)], s2, 5.4, BY, panelM, 3.0, 3.0); wall([E2[9], E2[10], E2[0]], s2, 0, 5.4, gf, 6, 5.4); wall([E2[9], E2[10], E2[0]], s2, 5.4, BY, panelM, 3.0, 3.0);
    kgFlat(grp, CBK, mRoof, BY, 4); collide(CBK, 0, BY); wall(CBK.concat([CBK[0]]), cks, BY - .35, BY + .35, whiteM, 3, 1, .04);
    wall([P(CA, 0), P(CA, .8)], s2, BY, 27, rust, 4.2, 4.2); // 기단 남면 끝의 직각 모서리 면(유리층이 이보다 살짝 안쪽에서 시작)
    plane(1.3, 1.3, sqM, P(1.6, 0), 15.5, ns); plane(2.0, 1.8, new THREE.MeshStandardMaterial({ color: 0x9a9690, roughness: .6 }), P(6.2, 0), 15.5, ns);
    // 동면 1층: 상점 유리 위 처마 띠 + ELGÂLA / OFFICE 브론즈 글자
    { const a0 = P(0, 1.5), a1 = P(0, 17.5), mid = [(a0[0] + a1[0]) / 2, (a0[1] + a1[1]) / 2]; boxAt(16, .45, .9, whiteM, mid, 5.35, ne, .45); }
    [...'ELGÂLA'].forEach((ch, k) => { const m = ccChar3D(ch, 1.5, '#8a6a3c'); const p = P(0, 9.2 + k * 1.05); if (m) mountLogo(m, p[0] + ne[0] * .15, G + 7.4, p[1] + ne[1] * .15, ne[0], ne[1], grp); });
    [...'OFFICE'].forEach((ch, k) => { const m = ccChar3D(ch, .62, '#6f5838'); const p = P(0, 10.5 + k * .52); if (m) mountLogo(m, p[0] + ne[0] * .15, G + 6.25, p[1] + ne[1] * .15, ne[0], ne[1], grp); });
    // 유리층(21~27.6m, 2개 층): 청록 유리 + 흰 멀리언, 위는 흰 테두리 + 평지붕(덮는 것 없음)
    const G0 = P(.8, 18.2), G1 = P(.8, 5.21), G2 = P(CA, .8); // G1에서 120° 꺾임
    { const GL = [G0, G1, G2], gs = s2, GR = [G0, G1, G2, P(CA, 18.2)];
      const blue = night(new THREE.MeshStandardMaterial({ map: T('eg2Teal', 128, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w * .6, h); gr.addColorStop(0, '#b9dbe0'); gr.addColorStop(.5, '#79aeb8'); gr.addColorStop(1, '#4f8592'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,255,255,.1)'; for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 2); }), roughness: .1, metalness: .45, emissive: 0xfff0d8, emissiveIntensity: 0 }));
      wall(GL, gs, BY, GY, blue, 1.6, 3.3); wall(GL, gs, GY, GY + .45, whiteM, 3, 1, .03); kgFlat(grp, GR, mRoof, GY + .4, 4); collide(GR, BY, GY + .4 - BY);
      const mul = []; for (let i = 0; i + 1 < GL.length; i++) { const [x1, z1] = GL[i], [x2, z2] = GL[i + 1], l = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / l, uz = (z2 - z1) / l, nx = uz * gs, nz = -ux * gs, n = Math.max(1, Math.round(l / 1.6)), a = Math.atan2(nx, nz);
        for (let k = 0; k <= n; k++) mul.push([x1 + ux * l * k / n + nx * .07, (BY + GY) / 2, z1 + uz * l * k / n + nz * .07, a, .14, GY - BY, .14]);
        for (const y of [BY + .12, (BY + GY) / 2]) mul.push([(x1 + x2) / 2 + nx * .07, y, (z1 + z2) / 2 + nz * .07, a, l, .2, .14]); }
      const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: .4 }), mul.length);
      mul.forEach(([x, y, z, a, sx, sy, sz], k) => { Q.setFromAxisAngle(Yv, a); M4.compose(new THREE.Vector3(x, G + y, z), Q, new THREE.Vector3(sx, sy, sz)); im.setMatrixAt(k, M4); }); grp.add(im); }

    // ── 매스(PLATEAU d4f099a9 정점 높이별 실측): 남동 모서리~북쪽 분홍 몸체 54m, 파사주 쪽 서단 39m, 그 위 탑 60.75m, 서단 기계실 64m, 북동 흰 원통형 탑 64m
    const WP = 2.813, FH = 3.375; // 분홍 창 격자: 가로 2.813m(탑 남동 모서리 a=8.44가 정확히 3칸), 층고 3.375m(27→54m = 8개 층)
    const PK = [P(8.44, 0), [430.9, -335.6], [435.5, -335.4], [439.5, -328.6], [435.5, -326.6], [440.8, -316.3], [446.2, -305.9], [438.5, -301.3], E2[4], E2[5], E2[6], WTnw, WTsw, P(8.44, 18.2)], ps = fkPolyOrient(PK); // 모서리 덩어리·유리층 위는 비움(분홍은 a=8.44 뒤로 물러남)
    wall([PK[0], PK[1]], ps, 27, 54, pink, WP, FH); wall(PK.slice(1, 7), ps, 39, 54, pink, WP, FH); wall(PK.slice(6, 12), ps, 27, 54, pink, WP, FH); wall([PK[12], PK[13], PK[0]], ps, 27, 54, pink, WP, FH); // 유리층 지붕 뒤로 물러난 분홍 동면
    kgFlat(grp, PK, mRoof, 53.9, 6); collide(PK, 27, 27); wall(PK.concat([PK[0]]), ps, 53.5, 54.0, whiteM, 3, 1, .05);
    const W39 = [[430.9, -335.6], E2[1], E2[2], E2[3], [446.2, -305.9], [440.8, -316.3], [435.5, -326.6], [439.5, -328.6], [435.5, -335.4]], ws = fkPolyOrient(W39);
    wall(W39.slice(0, 5), ws, 27, 39, pink, WP, FH); kgFlat(grp, W39, mRoof, 39, 6); collide(W39, 27, 12); wall(W39.slice(0, 5), ws, 38.6, 39.0, whiteM, 3, 1, .05);
    const TW = [[390.6, -315.1], [399.0, -298.5], [400.5, -295.6], [400.7, -292.2], [402.5, -288.2], [430.7, -302.8], [438.5, -301.3], [446.2, -305.9], [440.8, -316.3], [435.5, -326.6], [439.5, -328.6], [435.5, -335.4], [430.9, -335.6]], st = fkPolyOrient(TW), TH = 54 + 2 * FH;
    wall(TW, st, 54, TH, pink, WP, FH); wall([TW[0], TW[12]], ps, 54, TH, pink, WP, FH); // 남면은 아래 분홍 몸체와 같은 방향·시작 격자
    wall(TW.concat([TW[0]]), st, TH - .45, TH, whiteM, 3, 1, .06); kgFlat(grp, TW, mRoof, TH, 6); collide(TW, 54, TH - 54);
    const MR = [[425.3, -320.9], [435.5, -326.6], [439.5, -328.6], [435.5, -335.4], [431.9, -333.5], [421.6, -327.9]], sm = fkPolyOrient(MR); wall(MR.concat([MR[0]]), sm, TH, 64, whiteM, 3, 4); kgFlat(grp, MR, mRoof, 64, 4);
    // 탑 꼭대기 흰 ELGALA 글자(남면 서쪽 끝 맨 위, 스트리트뷰 2024.12)
    { const a = TW[12], b = TW[0], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, nx = -uz * ps, nz = ux * ps, lx = nz, lz = -nx, cx = a[0] + ux * 7 + nx * .12, cz = a[1] + uz * 7 + nz * .12;
      [...'ELGALA'].forEach((ch, k) => { const m = ccChar3D(ch, 1.3, '#f4f2ec'); if (m) mountLogo(m, cx + lx * (k - 2.5) * 1.0, G + TH - 1.3, cz + lz * (k - 2.5) * 1.0, nx, nz, grp); }); }
    // ── 흰 원통형 탑(북동, 0~64m, 스트리트뷰 2024.11 ×3): 동쪽에서 북쪽으로 둥글게 감기는 D자 평면, 가는 가로 줄눈 판넬, 곡면 남쪽 끝에서 약 1/5 지점에 작은 정사각창 세로 한 줄,
    //    북동쪽 위(약 50·54m)에 비스듬한 삼각 차양 2개. 평면: 남서 (394.4,-296.3)·남동 (383.8,-290.9)·북동 (389.7,-271.1)·북서 (404.1,-278.4) — PLATEAU 64m 지붕 꼭짓점
    { const SW = WTsw, SE = [383.8, -290.9], NW = WTnw, C1 = [387.08, -274.63], C2 = [396.86, -273.05], N = 28, cur = [];
      for (let i = 0; i <= N; i++) { const t = i / N, q = 1 - t; cur.push([q * q * q * SE[0] + 3 * q * q * t * C1[0] + 3 * q * t * t * C2[0] + t * t * t * NW[0], q * q * q * SE[1] + 3 * q * q * t * C1[1] + 3 * q * t * t * C2[1] + t * t * t * NW[1]]); }
      const WT = [SW].concat(cur), wsg = fkPolyOrient(WT);
      const wtM = mat(T('eg2Cyl', 256, 256, (g, w, h) => { const R = rng(71); g.fillStyle = '#e9e7e1'; g.fillRect(0, 0, w, h); for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.03)`; g.fillRect(R() * w, R() * h, 6 + R() * 16, 2 + R() * 4); } g.fillStyle = 'rgba(80,80,80,.2)'; for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 1); g.fillStyle = 'rgba(80,80,80,.16)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 1, h); }), .55);
      const NEc = [389.7, -271.1], BASE = [SW, SE, NEc, NW], bsg = fkPolyOrient(BASE); wall(BASE.concat([BASE[0]]), bsg, 0, 27, panelM, 3.0, 3.0); // 아래 기단부는 평평한 면(PLATEAU 평면 그대로), 곡면은 기단 위 27m부터 살짝 내밀며 시작(밑면 곡선 처마)
      slab(WT, 26.7, 27.0, whiteM); wall(WT.concat([WT[0]]), wsg, 27, 64, wtM, 1.6, 1.6); kgFlat(grp, WT, mRoof, 64, 4); wall(WT.concat([WT[0]]), wsg, 63.6, 64.1, whiteM, 3, 1, .06); collide(WT, 0, 64);
      const at = t => { const k = Math.min(N - 1, Math.floor(t * N)), f = t * N - k, a = cur[k], b = cur[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / l, tz = (b[1] - a[1]) / l; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, tz * wsg, -tx * wsg]; };
      const wins = []; { const [x, z, nx, nz] = at(.12); for (let y = 30.1; y < 62; y += 3.4) wins.push([x + nx * .03, G + y, z + nz * .03, Math.atan2(nx, nz)]); }
      { const l = Math.hypot(NEc[0] - SE[0], NEc[1] - SE[1]), tx = (NEc[0] - SE[0]) / l, tz = (NEc[1] - SE[1]) / l, nx = tz * bsg, nz = -tx * bsg, x = SE[0] + tx * l * .17, z = SE[1] + tz * l * .17; for (let y = 9.7; y < 26; y += 3.4) wins.push([x + nx * .03, G + y, z + nz * .03, Math.atan2(nx, nz)]); } // 같은 줄이 기단 면으로 이어짐(스트리트뷰)
      const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.15, 1.05), new THREE.MeshStandardMaterial({ color: 0x23282b, roughness: .3, metalness: .3 }), wins.length); wins.forEach(([x, y, z, r], k) => { Q.setFromAxisAngle(Yv, r); M4.compose(new THREE.Vector3(x, y, z), Q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(k, M4); }); grp.add(im);
      const finG = new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-1.9, 0), new THREE.Vector2(1.9, 0), new THREE.Vector2(.6, 3.0)]), { depth: .22, bevelEnabled: false }).rotateX(Math.PI / 2);
      for (const y of [50.4, 53.8]) { const [x, z, nx, nz] = at(.74), f = new THREE.Mesh(finG, whiteM); f.position.set(x, G + y, z); f.rotation.order = 'YXZ'; f.rotation.y = Math.atan2(nx, nz); f.rotation.x = .32; f.castShadow = true; grp.add(f); } }
    // E1 = エルガーラホール(PLATEAU bldg_1983d50a: 기단 34m·본체 44m·북서 조각 40m·원통 r7.9 49m·옥탑 56m)
    //   입면: 스트리트뷰 2019.10(パサージュ 북쪽 입구)·2026.8(시청 광장), Commons 'El Gâla Hall the façade'(2025.10)·'low-angle shot of the W side'(2025.8)
    //   → 서면·북서 = 청록 커튼월 유리 격자(속에 붉은 갈색 벽이 비침), 동쪽 = 은회색 금속 패널 + 작은 정사각창, 지붕 회색 원통 'ELGÂLA' + 작은 돔·안테나, 3층 높이 초록 타원 'ELGÂLA HALL'
    { const s1 = fkPolyOrient(E1);
      const glassE = nmat('eg1Glass', 256, 256, (g, w, h, em) => {
        if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); const R = rng(77); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) if (R() < .4) { g.fillStyle = 'rgba(255,226,180,.85)'; g.fillRect(i * 64 + 12, j * 64 + 18, 40, 30); } return; }
        g.fillStyle = '#6d392b'; g.fillRect(0, 0, w, h); const R = rng(78); for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,205,185'},.05)`; g.fillRect(R() * w, R() * h, 6, 3); }
        g.fillStyle = '#262b2f'; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) g.fillRect(i * 64 + 22, j * 64 + 22, 20, 24);
        const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, 'rgba(125,175,195,.5)'); gr.addColorStop(.5, 'rgba(60,112,124,.28)'); gr.addColorStop(1, 'rgba(140,190,205,.45)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
        g.fillStyle = '#a3bab5'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 6); g.fillStyle = '#8fa7a3'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 4, h); }, .12, .45);
      const silver = nmat('eg1Silver2', 256, 256, (g, w, h, em) => { const W = [[2, 1]]; // Commons 2025.10: 작은 창이 드문드문
        if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe6c0'; for (const [c, f] of W) g.fillRect(c * 51 + 8, f * 128 + 46, 36, 36); return; }
        g.fillStyle = '#c3c7ca'; g.fillRect(0, 0, w, h); const R = rng(79); for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(${R() < .5 ? '0,0,0' : '255,255,255'},.035)`; g.fillRect(R() * w, R() * h, 8, 4); }
        g.fillStyle = 'rgba(60,70,80,.28)'; for (let x = 0; x < w; x += 51.2) g.fillRect(x, 0, 2, h); g.fillStyle = 'rgba(60,70,80,.16)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 1.5);
        for (const [c, f] of W) { g.fillStyle = '#8e969b'; g.fillRect(c * 51 + 4, f * 128 + 42, 44, 44); g.fillStyle = '#3a4650'; g.fillRect(c * 51 + 8, f * 128 + 46, 36, 36); } }, .45, .35);
      const gfE = shop('eg1Gf', '#5d6b70'), gW = (L, y0, y1) => wall(L, s1, y0, y1, glassE, 6, 7);
      wall([E1[11], E1[0], E1[1]], s1, 0, 4.6, gfE, 6, 4.6); gW([E1[11], E1[0]], 4.6, 44); gW([E1[0], E1[1]], 4.6, 34); gW([E1[1], E1[2], E1[3]], 0, 34);
      wall([E1[3], E1[4], E1[5]], s1, 0, 4.6, gfE, 6, 4.6); gW([E1[3], E1[4], E1[5]], 4.6, 40);
      const SE_ = E1.slice(5); wall(SE_, s1, 0, 4.6, gfE, 6, 4.6); wall(SE_, s1, 4.6, 34, silver, 6, 7); kgFlat(grp, E1, mRoof, 34, 6);
      // 북서 40m 조각
      const SL = [[490.3, -263.9], [491.6, -264.4], [495.8, -250.0], [481.4, -245.8]], ssl = fkPolyOrient(SL); wall([SL[3], SL[0]], ssl, 34, 40, glassE, 6, 7); kgFlat(grp, SL, mRoof, 40, 6);
      // 본체 44m: 원통 호는 북서로 234° 볼록
      const CY = [481.9, -257.8], RC = 7.9, a1 = Math.atan2(-256.2 - CY[1], 474.5 - CY[0]), a2 = Math.atan2(-265.1 - CY[1], 485.1 - CY[0]), arc = [];
      { let b2 = a2; while (b2 > a1) b2 -= Math.PI * 2; for (let k = 1; k < 16; k++) { const th = a1 + (b2 - a1) * k / 16; arc.push([CY[0] + RC * Math.cos(th), CY[1] + RC * Math.sin(th)]); } }
      const TWa = [[489.9, -268.4], [456.1, -312.2], [448.9, -307.4], [438.5, -301.3], [436.5, -300.3], [438.5, -296.0], [440.9, -291.3], [447.8, -282.5], [450.7, -284.6], [461.7, -271.1], [458.7, -268.7], [470.8, -253.4], [474.5, -256.2]], TWb = [[485.1, -265.1], [488.1, -267.3]];
      const TWp = TWa.concat(arc, TWb), tsg = fkPolyOrient(TWp); wall(TWa.slice(1), tsg, 34, 44, silver, 6, 7); wall(TWb.concat([TWa[0]]), tsg, 34, 44, glassE, 6, 7); kgFlat(grp, TWp, mRoof, 44, 6);
      wall(TWp.concat([TWp[0]]), tsg, 43.8, 44.3, new THREE.MeshStandardMaterial({ color: 0xd2d5d7, roughness: .5, metalness: .3 }), 3, 1, .05);
      // 옥상 기계실(PLATEAU 47~48m) — 위치는 PLATEAU 높이 조각 중심 기준
      { const d1 = [.611, .792], p1 = [.792, -.611], c0 = [452, -297.5], q = (s, t) => [c0[0] + d1[0] * s + p1[0] * t, c0[1] + d1[1] * s + p1[1] * t], BX = [q(-6, -4), q(6, -4), q(6, 4), q(-6, 4)], bs = fkPolyOrient(BX); wall(BX.concat([BX[0]]), bs, 44, 47.5, silver, 6, 7); kgFlat(grp, BX, mRoof, 47.5, 4); }
      // 원통(회색 금속, 34→49) + 'ELGÂLA' 글자 + 작은 돔·옥탑·안테나
      const cylT = T('eg1Cyl', 256, 128, (g, w, h) => { g.fillStyle = '#a9adb0'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(50,55,60,.25)'; for (let y = 0; y < h; y += 21) g.fillRect(0, y, w, 1.5); for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 1.5, h); });
      const cylM = new THREE.MeshStandardMaterial({ map: cylT, roughness: .45, metalness: .4 }); cylT.repeat && (cylT.repeat.x = 1);
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(RC, RC, 15, 48, 1, true), cylM); cyl.position.set(CY[0], G + 41.5, CY[1]); cyl.castShadow = true; grp.add(cyl);
      const capC = new THREE.Mesh(new THREE.CircleGeometry(RC, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8e9194, roughness: .8 })); capC.position.set(CY[0], G + 49, CY[1]); grp.add(capC);
      const rim = new THREE.Mesh(new THREE.TorusGeometry(RC, .18, 6, 48).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xc9ccce, metalness: .5, roughness: .35 })); rim.position.set(CY[0], G + 49, CY[1]); grp.add(rim);
      { const c = document.createElement('canvas'); c.width = 1024; c.height = 192; const g = c.getContext('2d'); g.font = `700 150px "Helvetica Neue",Arial,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#25324d'; g.fillText('ELGÂLA', 512, 104);
        const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8; const dir = Math.atan2(470 - CY[0], -150 - CY[1]), L = 1.7;
        const band = new THREE.Mesh(new THREE.CylinderGeometry(RC + .06, RC + .06, 2.6, 32, 1, true, dir - L / 2, L), new THREE.MeshStandardMaterial({ map: tx, transparent: true, alphaTest: .3, roughness: .4, metalness: .3 })); band.position.set(CY[0], G + 45.8, CY[1]); grp.add(band); }
      { const dome = new THREE.Mesh(new THREE.SphereGeometry(3.4, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xb4b8bb, roughness: .4, metalness: .45 })); dome.scale.y = .5; dome.position.set(CY[0], G + 49, CY[1]); grp.add(dome);
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.0, 5.5, 20), new THREE.MeshStandardMaterial({ color: 0xa0a4a7, roughness: .5, metalness: .4 })); drum.position.set(480, G + 51.75, -261); grp.add(drum);
        const st = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: .6, roughness: .4 }), mast = new THREE.Mesh(new THREE.CylinderGeometry(.12, .2, 7, 6), st); mast.position.set(480, G + 58, -261); grp.add(mast);
        for (const y of [56, 58.2, 60.2]) { const bar = new THREE.Mesh(new THREE.BoxGeometry(1.6, .08, .08), st); bar.position.set(480, G + y, -261); grp.add(bar); } }
      // 초록 타원 'ELGÂLA HALL'(북쪽 조각 서면, 약 3층 높이 11m)
      { const p = E1[3], q = E1[4], l = Math.hypot(q[0] - p[0], q[1] - p[1]), ux = (q[0] - p[0]) / l, uz = (q[1] - p[1]) / l, nx = uz * s1, nz = -ux * s1, x0 = p[0] + ux * l * .65, z0 = p[1] + uz * l * .65, rx = 3.0, ry = 1.65;
        const sh = new THREE.Shape(); sh.absellipse(0, 0, rx, ry, 0, Math.PI * 2, false, 0);
        const side = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: .22, bevelEnabled: false, curveSegments: 40 }), new THREE.MeshStandardMaterial({ color: 0x1d7a4c, roughness: .4 }));
        const c = document.createElement('canvas'); c.width = 512; c.height = 282; const g = c.getContext('2d'); g.fillStyle = '#1d7a4c'; g.fillRect(0, 0, 512, 282); g.strokeStyle = '#eef6f0'; g.lineWidth = 7; g.beginPath(); g.ellipse(256, 141, 240, 126, 0, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#f4f8f4'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 92px "Times New Roman",Georgia,serif`; g.fillText('ELGÂLA', 256, 104); g.fillText('HALL', 256, 196);
        const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; const fg = new THREE.ShapeGeometry(sh, 40), pa = fg.attributes.position, uv = fg.attributes.uv; for (let i = 0; i < pa.count; i++) uv.setXY(i, (pa.getX(i) + rx) / (2 * rx), (pa.getY(i) + ry) / (2 * ry)); fg.translate(0, 0, .225);
        const front = new THREE.Mesh(fg, night(new THREE.MeshStandardMaterial({ map: tx, emissiveMap: tx, emissive: 0xffffff, emissiveIntensity: 0, roughness: .4 })));
        const sg = new THREE.Group(); sg.add(side, front); sg.position.set(x0 + nx * .12, G + 11, z0 + nz * .12); sg.rotation.y = Math.atan2(nx, nz); grp.add(sg); }
      collide(E1, 0, 44); }
    // 세로 초록 DAIMARU 간판: 초록 판 + 공식 로고(흰색) 세로 배치 — ① パサージュ 남쪽 입구 모따기면 ② 북쪽 입구 크림 기둥(스트리트뷰 2019.10)
    const dmBlade = (cx, cz, nx, nz, y, hh) => { const c = document.createElement('canvas'); c.width = 160; c.height = 1024; const g = c.getContext('2d'); const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const paint = im => { g.fillStyle = '#0f8a5f'; g.fillRect(0, 0, 160, 1024); g.strokeStyle = '#e7f3ec'; g.lineWidth = 6; g.strokeRect(8, 8, 144, 1008); if (im) { const t2 = document.createElement('canvas'); t2.width = im.width; t2.height = im.height; const g2 = t2.getContext('2d'); g2.drawImage(im, 0, 0); g2.globalCompositeOperation = 'source-in'; g2.fillStyle = '#f6f6f2'; g2.fillRect(0, 0, im.width, im.height); const k = 900 / im.width; g.save(); g.translate(80, 512); g.rotate(Math.PI / 2); g.drawImage(t2, -im.width * k / 2, -im.height * k / 2, im.width * k, im.height * k); g.restore(); } tex.needsUpdate = true; };
      paint(null); const gm = new THREE.MeshStandardMaterial({ color: 0x0f8a5f }), fm = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: .15 });
      const sgn = new THREE.Mesh(new THREE.BoxGeometry(1.3, hh, .35), [gm, gm, gm, gm, fm, gm]); sgn.position.set(cx, G + y, cz); sgn.rotation.y = Math.atan2(nx, nz); grp.add(sgn);
      let n = 0; const t = () => { const im = world.logoImgs && world.logoImgs.deptImg && world.logoImgs.deptImg.daimaru; if (im) return paint(im); if (++n < 40) setTimeout(t, 800); }; t(); };
    { const p = E2[1], q = E2[2], ln = Math.hypot(p[0] - q[0], p[1] - q[1]), ux = (q[0] - p[0]) / ln, uz = (q[1] - p[1]) / ln, nx = uz * s2, nz = -ux * s2; dmBlade((p[0] + q[0]) / 2 + nx * .5, (p[1] + q[1]) / 2 + nz * .5, nx, nz, 11.5, 12.0); }
    // パサージュ 북쪽 입구의 크림 석조 기둥(エルガーラホール 북서 모서리 앞, 0~21m, 위에 기둥머리 — 볼트가 여기서 솟음) + 정면에 초록 DAIMARU 세로 간판
    { const ax = [.608, .793], pp = [.935, -.355], c0 = [489.8 + ax[0] * 1.3 + pp[0] * 1.2, -268.5 + ax[1] * 1.3 + pp[1] * 1.2], rot = Math.atan2(ax[0], ax[1]);
      const pierT = T('dmPier', 128, 512, (g, w, h) => { g.fillStyle = '#d9cfbc'; g.fillRect(0, 0, w, h); const R = rng(95); for (let i = 0; i < 200; i++) { g.fillStyle = `rgba(${R() < .5 ? '90,70,40' : '255,250,240'},.06)`; g.fillRect(R() * w, R() * h, 8, 3); } g.fillStyle = 'rgba(100,80,55,.4)'; for (let y = h * .62; y < h; y += 16) g.fillRect(0, y, w, 2); for (let y = 0; y < h * .62; y += 32) g.fillRect(0, y, w, 1); g.fillStyle = 'rgba(100,80,55,.25)'; g.fillRect(10, 0, 3, h * .62); g.fillRect(w - 13, 0, 3, h * .62); });
      const pm = new THREE.MeshStandardMaterial({ map: pierT, roughness: .8 }), cm = new THREE.MeshStandardMaterial({ color: 0xe0d7c4, roughness: .75 });
      const add = (w, hh, d, y, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m); b.position.set(c0[0], G + y, c0[1]); b.rotation.y = rot; b.castShadow = true; grp.add(b); return b; };
      add(2.4, 20.4, 2.4, 10.2, pm); add(2.9, .9, 2.9, .45, cm); add(3.0, .5, 3.0, 20.55, cm); add(3.4, 1.0, 3.4, 21.3, cm);
      dmBlade(c0[0] + ax[0] * 1.38, c0[1] + ax[1] * 1.38, ax[0], ax[1], 10.8, 9.5); collide([[c0[0] - 1.3, c0[1] - 1.3], [c0[0] + 1.3, c0[1] - 1.3], [c0[0] + 1.3, c0[1] + 1.3], [c0[0] - 1.3, c0[1] + 1.3]], 0, 21); }
    // 정류장 유리 지붕 2개(天神大丸前 버스정류장, 스트리트뷰): 초록빛 유리 지붕·뒷판 + 철골 X 가새 — 남면 앞 보도
    { const glass = new THREE.MeshStandardMaterial({ color: 0x9fd4bf, roughness: .1, metalness: .2, transparent: true, opacity: .42, depthWrite: false, side: THREE.DoubleSide }), steel = new THREE.MeshStandardMaterial({ color: 0x8c9a95, metalness: .6, roughness: .35 });
      for (const [s0, s1] of [[2.5, 12.5], [14.5, 25.5]]) { const a0 = sP(s0), a1 = sP(s1), len = s1 - s0, mid = [(a0[0] + a1[0]) / 2 + ns[0] * 5.2, (a0[1] + a1[1]) / 2 + ns[1] * 5.2], rot = Math.atan2(ns[0], ns[1]);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(len, .06, 2.6), glass); roof.position.set(mid[0], G + 2.9, mid[1]); roof.rotation.y = rot; grp.add(roof);
        const back = new THREE.Mesh(new THREE.PlaneGeometry(len, 2.2), glass); back.position.set(mid[0] + ns[0] * 1.2, G + 1.6, mid[1] + ns[1] * 1.2); back.rotation.y = rot; grp.add(back);
        const n = Math.round(len / 2.5); for (let k = 0; k <= n; k++) { const t = -len / 2 + len * k / n, px = mid[0] + u[0] * -t + ns[0] * 1.2, pz = mid[1] + u[1] * -t + ns[1] * 1.2; const c = new THREE.Mesh(new THREE.BoxGeometry(.1, 2.9, .1), steel); c.position.set(px, G + 1.45, pz); grp.add(c);
          if (k < n) { const xl = len / n, dl = Math.hypot(xl, 2.2), ang = Math.atan2(2.2, xl); for (const sgn of [1, -1]) { const br = new THREE.Mesh(new THREE.BoxGeometry(dl, .05, .05), steel); br.position.set(px + u[0] * -xl / 2 + ns[0] * .02, G + 1.6, pz + u[1] * -xl / 2 + ns[1] * .02); br.rotation.set(0, rot, 0); br.rotateZ(sgn * ang); grp.add(br); } } }
        const beam = new THREE.Mesh(new THREE.BoxGeometry(len, .14, .14), steel); beam.position.set(mid[0] + ns[0] * 1.2, G + 2.85, mid[1] + ns[1] * 1.2); beam.rotation.y = rot; grp.add(beam); } }
  }

  // ════ 3) パサージュ(パサージュ通り) 유리 볼트: 本館 동면 ↔ エルガーラ 서면, 22m에서 솟아 28m(PLATEAU) 꼭대기, 아치 리브 + 2층 연결다리
  { const L1a = [504.8, -274.2], L1b = [451.3, -344.0], R = [[489.8, -268.5], [455.8, -312.1], [439.0, -334.6]], closest = (x, z) => { let best = null, bd = 1e9; for (let i = 0; i + 1 < R.length; i++) { const [ax, az] = R[i], [bx, bz] = R[i + 1], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz))), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - x, pz - z); if (d < bd) { bd = d; best = [px, pz]; } } return best; };
    const NS = 24, NA = 10, Y0 = 21.0, Y1 = 28.0, arcs = [];
    for (let i = 0; i <= NS; i++) { const t = i / NS, a = [L1a[0] + (L1b[0] - L1a[0]) * t, L1a[1] + (L1b[1] - L1a[1]) * t], b = closest(a[0], a[1]); const arc = []; for (let j = 0; j <= NA; j++) { const u = j / NA; arc.push([a[0] + (b[0] - a[0]) * u, Y0 + (Y1 - Y0) * Math.sin(Math.PI * u), a[1] + (b[1] - a[1]) * u]); } arcs.push(arc); }
    const pos = []; for (let i = 0; i < NS; i++) for (let j = 0; j < NA; j++) { const p0 = arcs[i][j], p1 = arcs[i][j + 1], q0 = arcs[i + 1][j], q1 = arcs[i + 1][j + 1]; pos.push(...p0, ...q0, ...q1, ...p0, ...q1, ...p1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((v, k) => k % 3 === 1 ? v + G : v), 3)); g.computeVertexNormals();
    grp.add(new THREE.Mesh(g, night(new THREE.MeshStandardMaterial({ color: 0xb9cdd6, roughness: .08, metalness: .35, transparent: true, opacity: .38, side: THREE.DoubleSide, depthWrite: false, emissive: 0xfff2dc, emissiveIntensity: 0 }))));
    const ribs = []; for (let i = 0; i <= NS; i++) for (let j = 0; j < NA; j++) ribs.push([arcs[i][j], arcs[i][j + 1], .22]); for (const j of [0, 3, 5, 7, NA]) for (let i = 0; i < NS; i++) ribs.push([arcs[i][j], arcs[i + 1][j], .16]);
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xd9dad6, roughness: .4, metalness: .5 }), ribs.length), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), Yv = new THREE.Vector3(0, 1, 0);
    ribs.forEach(([p, q, th], k) => { const A = new THREE.Vector3(p[0], G + p[1], p[2]), Bv = new THREE.Vector3(q[0], G + q[1], q[2]), d = Bv.clone().sub(A), l = d.length(); Q.setFromUnitVectors(Yv, d.normalize()); M4.compose(A.add(Bv).multiplyScalar(.5), Q, new THREE.Vector3(th, l, th)); im.setMatrixAt(k, M4); }); im.castShadow = true; grp.add(im);
    // 2층 연결다리(남쪽 입구 가까이, 사진 3): 흰 판넬 + 유리 띠
    { const t = .86, a = [L1a[0] + (L1b[0] - L1a[0]) * t, L1a[1] + (L1b[1] - L1a[1]) * t], b = closest(a[0], a[1]), l = Math.hypot(b[0] - a[0], b[1] - a[1]), br = new THREE.Mesh(new THREE.BoxGeometry(5.0, 3.6, l), [0, 1, 2, 3, 4, 5].map(i => i < 2 ? new THREE.MeshStandardMaterial({ map: T('egBridge', 128, 64, (g2, w, h) => { g2.fillStyle = '#eceae6'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#5b6b75'; g2.fillRect(0, h * .3, w, h * .4); g2.fillStyle = '#d8d8d4'; for (let x = 0; x < w; x += 16) g2.fillRect(x, h * .3, 2, h * .4); }), roughness: .5 }) : new THREE.MeshStandardMaterial({ color: 0xe6e4df })));
      br.position.set((a[0] + b[0]) / 2, G + 8.2, (a[1] + b[1]) / 2); br.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]); br.castShadow = true; grp.add(br); }
    // 2층 연결다리 ② 북쪽 입구 바로 안(스트리트뷰 2019.10): 흰 틀 + 큰 유리창 띠, 아래 어두운 띠
    { const t = .075, a = [L1a[0] + (L1b[0] - L1a[0]) * t, L1a[1] + (L1b[1] - L1a[1]) * t], b = closest(a[0], a[1]), l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const sideM = night(new THREE.MeshStandardMaterial({ map: T('egBridge2', 256, 96, (g2, w, h) => { g2.fillStyle = '#ecebe7'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#3d454b'; g2.fillRect(0, h * .84, w, h * .16); for (let k = 0; k < 4; k++) { const x0 = k * 64 + 6; g2.fillStyle = '#8c99a0'; g2.fillRect(x0, h * .2, 52, h * .54); const gr = g2.createLinearGradient(x0, 0, x0 + 52, h); gr.addColorStop(0, '#c4d3da'); gr.addColorStop(.6, '#7f939d'); gr.addColorStop(1, '#a9bcc4'); g2.fillStyle = gr; g2.fillRect(x0 + 3, h * .22, 46, h * .5); g2.fillStyle = '#e9e8e4'; g2.fillRect(x0 + 24, h * .22, 3, h * .5); } }), roughness: .45, emissive: 0xfff0d8, emissiveIntensity: 0 }));
      const br = new THREE.Mesh(new THREE.BoxGeometry(5.0, 3.8, l), [sideM, sideM, new THREE.MeshStandardMaterial({ color: 0xe6e4df }), new THREE.MeshStandardMaterial({ color: 0x40474d }), new THREE.MeshStandardMaterial({ color: 0xe6e4df }), new THREE.MeshStandardMaterial({ color: 0xe6e4df })]);
      br.position.set((a[0] + b[0]) / 2, G + 8.3, (a[1] + b[1]) / 2); br.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]); br.castShadow = true; grp.add(br); }
  }

  // ════ 4) 西鉄 고가: 솔라리아 터미널 남면에서 나와 国体道路를 건너 남쪽으로 — 위 선로 상판(3선→2선) + 아래 고속버스 램프 2줄(흰 타일 난간 + 파란 띠)
  const kok = [[676.8, -497.3], [586.2, -455.7], [551.3, -433.3], [531.3, -420.8], [511.5, -408.7], [495.8, -399.0], [481.3, -389.4], [430.4, -356.3]], roads = [kok, [[531.3, -420.8], [527.2, -427.7], [507.8, -459.7], [496.9, -481.7], [488.1, -502.5]], [[530.9, -473.5], [507.8, -459.7], [480.4, -443.3]], [[568.9, -497.7], [534.1, -475.5]]];
  const dRoad = (x, z) => { let m = 1e9; for (const L of roads) for (let i = 0; i + 1 < L.length; i++) { const [ax, az] = L[i], [bx, bz] = L[i + 1], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz))); m = Math.min(m, Math.hypot(x - ax - dx * t, z - az - dz * t)); } return m; };
  const tileW = nmat('ntTile', 256, 128, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); return; } g.fillStyle = '#e9e8e3'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(80,80,80,.28)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 2); g.fillStyle = '#2f5fb5'; g.fillRect(0, 6, w, 7); }, .5);
  const tileR = mat(T('ntTileR', 256, 128, (g, w, h) => { g.fillStyle = '#e4e3de'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(80,80,80,.25)'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 2); }), .5);
  const conc = new THREE.MeshStandardMaterial({ color: 0x9d9c97, roughness: .85, side: THREE.DoubleSide }), soffit = new THREE.MeshStandardMaterial({ map: T('ntSoffit', 128, 128, (g, w, h) => { g.fillStyle = '#8e8d88'; g.fillRect(0, 0, w, h); g.fillStyle = '#6d6c68'; for (let y = 0; y < h; y += 32) g.fillRect(0, y, w, 8); }), roughness: .9, side: THREE.DoubleSide });
  // 띠 형상 빌더: 중심선·폭·윗면 높이 함수 → 상판(두께), 아랫면, 양옆 난간
  const resample = (L, step) => { const out = []; for (let i = 0; i + 1 < L.length; i++) { const [ax, az] = L[i], [bx, bz] = L[i + 1], l = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(l / step)); for (let k = 0; k < n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); } out.push(L[L.length - 1]); return out; };
  const deck = (L, wid, top, thick, parH, parM, step = 4) => { const P = resample(L, step); let acc = 0; const S = P.map((p, i) => { if (i) acc += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]); return acc; }), tot = acc;
    const fr = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l, w = wid(S[i], tot) / 2, y = top(S[i], tot); return { L: [p[0] - uz * w, p[1] + ux * w], R: [p[0] + uz * w, p[1] - ux * w], y, s: S[i] }; });
    const pos = [], uv = [], sp = [], par = [], puv = []; const q = (A, Bq, C, D, arr) => arr.push(...A, ...Bq, ...C, ...A, ...C, ...D);
    for (let i = 0; i + 1 < fr.length; i++) { const a = fr[i], b = fr[i + 1];
      q([a.L[0], a.y, a.L[1]], [a.R[0], a.y, a.R[1]], [b.R[0], b.y, b.R[1]], [b.L[0], b.y, b.L[1]], pos); // 윗면
      q([a.L[0], a.y - thick, a.L[1]], [b.L[0], b.y - thick, b.L[1]], [b.R[0], b.y - thick, b.R[1]], [a.R[0], a.y - thick, a.R[1]], sp); for (let k = 0; k < 6; k++) uv.push(0, 0);
      for (const sd of ['L', 'R']) { const A = a[sd], Bq = b[sd]; q([A[0], a.y - thick, A[1]], [Bq[0], b.y - thick, Bq[1]], [Bq[0], b.y + parH, Bq[1]], [A[0], a.y + parH, A[1]], par); const u0 = a.s / 4, u1 = b.s / 4, v1 = (thick + parH) / 4; puv.push(u0, 0, u1, 0, u1, v1, u0, 0, u1, v1, u0, v1); } }
    const mk = (arr, m, uvs) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr.map((v, k) => k % 3 === 1 ? v + G : v), 3)); if (uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); else { const u2 = []; for (let k = 0; k < arr.length; k += 3) u2.push(arr[k] / 4, arr[k + 2] / 4); g.setAttribute('uv', new THREE.Float32BufferAttribute(u2, 2)); } g.computeVertexNormals(); const ms = new THREE.Mesh(g, m); ms.castShadow = ms.receiveShadow = true; grp.add(ms); return ms; };
    parM.side = THREE.DoubleSide; mk(pos, conc); mk(sp, soffit); mk(par, parM, puv); return { fr, tot }; };
  // 선로 고가: 상판 윗면 14.5m(역 2층 플랫폼 높이에서 남쪽으로 점차 낮아짐), 폭 14m(3선) → 9.5m(2선)
  const RC = [[549.5, -408.0], [541.5, -424.0], [533.6, -445.0], [526.0, -463.0], [519.0, -482.0], [509.4, -509.0], [500.5, -532.0], [490.8, -559.0], [481.4, -590.0], [475.3, -615.0], [470.3, -640.0]];
  const rail = deck(RC, (s) => s < 22 ? 14.5 : s < 62 ? 14.5 - 5 * (s - 22) / 40 : 9.5, (s, t) => 14.5 - 3.0 * s / t, 2.2, 1.7, tileR, 4);
  // 선로: 궤도마다 짙은 자갈 띠 + 레일 2줄(폭 14m 구간 3선 → 9.5m 구간 2선) — 상판 윗면 위
  { const ball = [], rails = []; for (let i = 0; i + 1 < rail.fr.length; i++) { const a = rail.fr[i], b = rail.fr[i + 1], wa = Math.hypot(a.R[0] - a.L[0], a.R[1] - a.L[1]), offs = wa > 12 ? [-4.3, 0, 4.3] : [-2.3, 2.3];
      const cA = [(a.L[0] + a.R[0]) / 2, (a.L[1] + a.R[1]) / 2], cB = [(b.L[0] + b.R[0]) / 2, (b.L[1] + b.R[1]) / 2], vA = [(a.R[0] - a.L[0]) / wa, (a.R[1] - a.L[1]) / wa], wb = Math.hypot(b.R[0] - b.L[0], b.R[1] - b.L[1]), vB = [(b.R[0] - b.L[0]) / wb, (b.R[1] - b.L[1]) / wb], offB = wb > 12 ? offs : [-2.3, 2.3];
      offs.forEach((o, k) => { const ob = offB[Math.min(k, offB.length - 1)]; for (const [d0, d1, arr, h] of [[-1.5, 1.5, ball, .06], [-.82, -.7, rails, .2], [.7, .82, rails, .2]]) { const p = (c, v, oo, d) => [c[0] + v[0] * (oo + d), c[1] + v[1] * (oo + d)], A0 = p(cA, vA, o, d0), A1 = p(cA, vA, o, d1), B0 = p(cB, vB, ob, d0), B1 = p(cB, vB, ob, d1), ya = a.y + h, yb = b.y + h; arr.push(A0[0], ya, A0[1], B0[0], yb, B0[1], B1[0], yb, B1[1], A0[0], ya, A0[1], B1[0], yb, B1[1], A1[0], ya, A1[1]); } }); }
    for (const [arr, m] of [[ball, new THREE.MeshStandardMaterial({ color: 0x5b5751, roughness: 1, side: THREE.DoubleSide })], [rails, new THREE.MeshStandardMaterial({ color: 0x9a9894, metalness: .7, roughness: .35, side: THREE.DoubleSide })]]) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr.map((v, k) => k % 3 === 1 ? v + G : v), 3)); g.computeVertexNormals(); grp.add(new THREE.Mesh(g, m)); } }
  // 선로·전차선 기둥(30m마다 문형) + 교각(도로 위 제외)
  { const pm = new THREE.MeshStandardMaterial({ color: 0x6f7477, metalness: .5, roughness: .45 }), piers = new THREE.MeshStandardMaterial({ color: 0xa3a29d, roughness: .85 });
    rail.fr.forEach((f, i) => { if (i % 7 === 3) for (const sd of [f.L, f.R]) { const c = new THREE.Mesh(new THREE.BoxGeometry(.25, 5.0, .25), pm); c.position.set(sd[0], G + f.y + 2.5, sd[1]); grp.add(c); }
      if (i % 7 === 3) { const l = Math.hypot(f.R[0] - f.L[0], f.R[1] - f.L[1]), bm = new THREE.Mesh(new THREE.BoxGeometry(.18, .3, l), pm); bm.position.set((f.L[0] + f.R[0]) / 2, G + f.y + 4.9, (f.L[1] + f.R[1]) / 2); bm.rotation.y = Math.atan2(f.R[0] - f.L[0], f.R[1] - f.L[1]); grp.add(bm); }
      if (i % 5 === 2 && f.s > 18) for (const k of [.18, .82]) { const x = f.L[0] + (f.R[0] - f.L[0]) * k, z = f.L[1] + (f.R[1] - f.L[1]) * k; if (dRoad(x, z) < 5.5) continue; const p = new THREE.Mesh(new THREE.BoxGeometry(1.4, f.y - 2.2, 1.4), piers); p.position.set(x, G + (f.y - 2.2) / 2, z); p.castShadow = true; grp.add(p); } }); }
  // 고속버스 램프 2줄: 터미널 3층(윗면 9.5m) → 남쪽 지상(OSM 끝점 (452,-622))
  const BR1 = [[538.6, -410.0], [530.3, -426.9], [519.7, -445.0], [506.4, -467.5], [499.5, -483.4], [490.9, -506.5], [481.9, -531.1], [475.6, -552.2], [467.1, -578.7], [452.4, -621.6]];
  const BR2 = [[544.6, -413.8], [538.3, -430.7], [527.1, -455.8], [511.7, -477.8], [498.7, -497.7], [490.2, -519.5], [477.1, -557.1], [462.1, -604.2], [457.9, -621.8]];
  for (const BRx of [BR1, BR2]) { const d = deck(BRx, () => 6.4, (s, t) => .25 + 9.25 * Math.max(0, 1 - s / t) ** 1.0, 1.4, 2.4, tileW, 4);
    const pier = new THREE.MeshStandardMaterial({ color: 0xa6a5a0, roughness: .85 }); d.fr.forEach((f, i) => { if (i % 4 !== 2 || f.y < 2.5) return; const x = (f.L[0] + f.R[0]) / 2, z = (f.L[1] + f.R[1]) / 2; if (dRoad(x, z) < 6) return; const p = new THREE.Mesh(new THREE.CylinderGeometry(.6, .7, f.y - 1.4, 10), pier); p.position.set(x, G + (f.y - 1.4) / 2, z); p.castShadow = true; grp.add(p); }); }
  // 고가 아래 건물(OSM 621936767, PLATEAU 없음): 분홍 화강석 기단 + 회색 타일, 위로 버스 램프·선로가 지나가므로 2층(6m)까지
  { const S1 = [[544.4, -442.0], [527.1, -430.8], [511.8, -456.1], [512.5, -458.8], [530.3, -469.4], [531.8, -468.5]], s = fkPolyOrient(S1), r = S1.concat([S1[0]]);
    wall(r, s, 0, 4.2, mat(T('ntGranite', 128, 128, (g, w, h) => { g.fillStyle = '#9a6f68'; g.fillRect(0, 0, w, h); const R2 = rng(4); for (let i = 0; i < 500; i++) { g.fillStyle = R2() < .5 ? 'rgba(0,0,0,.1)' : 'rgba(255,255,255,.08)'; g.fillRect(R2() * w, R2() * h, 2, 2); } g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, 2, h); g.fillStyle = '#2d3236'; g.fillRect(w * .15, h * .15, w * .7, h * .85); }), .5), 4, 4.2);
    wall(r, s, 4.2, 6.0, nmat('ntGreyTile', 128, 128, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); return; } g.fillStyle = '#c9c9c4'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(70,70,70,.3)'; for (let x = 0; x < w; x += 21) g.fillRect(x, 0, 2, h); for (let y = 0; y < h; y += 21) g.fillRect(0, y, w, 2); }), 4.2, 4.2); kgFlat(grp, S1, mRoof, 6.0, 6); collide(S1, 0, 6.0); }
  // 솔라리아 터미널 남면의 고가·램프 출입구(어두운 개구부) — 터미널 모델 벽 바로 앞
  { const face = [[558.3, -418.7], [553.7, -419.6], [548.5, -416.4], [544.6, -413.8], [538.6, -410.0], [532.0, -405.8]], dk = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 1 });
    const portal = (cx, cz, w, y0, y1) => { let best = null, bd = 1e9; for (let i = 0; i + 1 < face.length; i++) { const [ax, az] = face[i], [bx, bz] = face[i + 1], dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / (dx * dx + dz * dz))), px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - cx, pz - cz); if (d < bd) { bd = d; best = { px, pz, ux: dx / Math.hypot(dx, dz), uz: dz / Math.hypot(dx, dz) }; } } let nx = best.uz, nz = -best.ux; if ((best.px + nx - 580) ** 2 + (best.pz + nz + 340) ** 2 < (best.px - 580) ** 2 + (best.pz + 340) ** 2) { nx = -nx; nz = -nz; }
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, y1 - y0), dk); m.position.set(best.px + nx * .35, G + (y0 + y1) / 2, best.pz + nz * .35); m.rotation.y = Math.atan2(nx, nz); grp.add(m); };
    portal(547.5, -415.5, 15.0, 12.3, 16.6); portal(538.6, -410.0, 6.6, 8.1, 12.0); portal(544.6, -413.8, 6.6, 8.1, 12.0); }

  // ════ 5) ソラリアパークサイドビル(PLATEAU 32m·옥탑 39m) + 솔라리아 터미널 5층 ↔ 이 건물 8층 연결통로
  { const PK = [[580.2, -385.8], [592.0, -388.8], [577.3, -437.1], [561.1, -426.2], [572.1, -400.7], [574.0, -401.8]];
    // 국체도로 쪽 남동 모서리(577.3,-437.1)를 둥글게(사진: 둥근 모서리 띠창)
    const round = (P, idx, r, n = 8) => { const out = []; P.forEach((p, i) => { if (i !== idx) { out.push(p); return; } const a = P[(i - 1 + P.length) % P.length], b = P[(i + 1) % P.length], la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]), pa = [p[0] + (a[0] - p[0]) * r / la, p[1] + (a[1] - p[1]) * r / la], pb = [p[0] + (b[0] - p[0]) * r / lb, p[1] + (b[1] - p[1]) * r / lb]; for (let k = 0; k <= n; k++) { const t = k / n, u = 1 - t; out.push([u * u * pa[0] + 2 * u * t * p[0] + t * t * pb[0], u * u * pa[1] + 2 * u * t * p[1] + t * t * pb[1]]); } }); return out; };
    const P = round(PK, 2, 6), s = fkPolyOrient(P), r = P.concat([P[0]]), FH = 3.6;
    const band = nmat('pkBand', 256, 128, (g, w, h, em) => { if (em) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff2da'; g.fillRect(0, h * .46, w, h * .36); return; } g.fillStyle = '#cbbfaa'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(90,70,50,.18)'; for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 1); g.fillStyle = '#9fbccd'; g.fillRect(0, h * .46, w, h * .36); const gr = g.createLinearGradient(0, h * .46, 0, h * .82); gr.addColorStop(0, 'rgba(255,255,255,.45)'); gr.addColorStop(1, 'rgba(60,90,110,.2)'); g.fillStyle = gr; g.fillRect(0, h * .46, w, h * .36); g.fillStyle = '#e8ece9'; for (let x = 0; x < w; x += 64) g.fillRect(x, h * .46, 3, h * .36); g.fillStyle = '#d9d0bd'; g.fillRect(0, h * .4, w, h * .06); });
    wall(r, s, 0, 4.6, shop('pkShop', '#8d8577'), 6, 4.6); wall(r, s, 4.6, 32, band, 6.0, FH); kgFlat(grp, P, mRoof, 32, 6); collide(P, 0, 32);
    const PH2 = [[570, -406], [580, -410], [576, -424], [566, -420]]; wall(PH2.concat([PH2[0]]), fkPolyOrient(PH2), 32, 39, mat(T('pkTop', 64, 64, (g, w, h) => { g.fillStyle = '#c6bca9'; g.fillRect(0, 0, w, h); }), .8), 4, 4); kgFlat(grp, PH2, mRoof, 39, 4);
    // 둥근 기둥(모서리 2~4층 들인 부분, 사진 7) — 모서리 곡면 중앙 앞
    const mid = P[2 + 4], c = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, 14, 14), new THREE.MeshStandardMaterial({ color: 0xd8d2c6, roughness: .5 })); c.position.set(mid[0] + .0, G + 7, mid[1]); c.castShadow = true; grp.add(c);
    // 연결통로: 터미널 남동면(x≈567.2) ↔ 파크사이드 서면(x≈572.1), z≈-402, 바닥 25.6m(파크사이드 8층 바닥 = 1층 4.6m + 6개 층×3.6m) — 아래 베이지 타일 + 위 유리 띠
    const a = [566.6, -401.5], b = [572.8, -402.4], l = Math.hypot(b[0] - a[0], b[1] - a[1]), sk = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.0, l + .6), [0, 1, 2, 3, 4, 5].map(i => i < 2 ? new THREE.MeshStandardMaterial({ map: T('pkSky', 128, 128, (g, w, h) => { g.fillStyle = '#cfc5b2'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(80,60,40,.2)'; for (let x = 0; x < w; x += 16) g.fillRect(x, h * .45, 1, h * .55); g.fillStyle = '#86a6b6'; g.fillRect(0, h * .08, w, h * .3); g.fillStyle = '#e3e6e3'; for (let x = 0; x < w; x += 32) g.fillRect(x, h * .08, 2, h * .3); }), roughness: .5 }) : new THREE.MeshStandardMaterial({ color: 0xcfc6b5, roughness: .7 })));
    sk.position.set((a[0] + b[0]) / 2, G + 25.6 + 2.0, (a[1] + b[1]) / 2); sk.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]); sk.castShadow = true; grp.add(sk); }
}
function buildMina() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'Mina'; scene.add(grp);
  const A = [765.3, 153.5], C = [752.6, 115.9], B = [721.4, 125.0], u1 = [-.3198, -.9475], u2 = [-.960, .280], t = 13.4;
  const S = [C[0] - u1[0] * t, C[1] - u1[1] * t], E = [C[0] + u2[0] * t, C[1] + u2[1] * t], arc = []; for (let k = 0; k <= 12; k++) { const s = k / 12, a = (1 - s) * (1 - s), b = 2 * s * (1 - s), c = s * s; arc.push([a * S[0] + b * C[0] + c * E[0], a * S[1] + b * C[1] + c * E[1]]); }
  const J = [731.2, 155.0]; // 높은 남쪽동 / 낮은 북쪽동(渡辺通り 쪽 날개) 경계 — 사진에서 모서리 북쪽으로 약 25m 지나 한 단 낮아짐
  const PS = [A, ...arc, B, J], PN = [J, [734.1, 163.5], [753.8, 221.8], [779.7, 211.9], [784.4, 210.5], A];
  const base = 10.0;
  const rib = new THREE.MeshStandardMaterial({ map: kgTex('mnRib', (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#b9ad94'); gr.addColorStop(.25, '#ddd2bb'); gr.addColorStop(.55, '#e6dcc6'); gr.addColorStop(.8, '#cfc3aa'); gr.addColorStop(1, '#b4a88f'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(80,70,55,.25)'; g.fillRect(0, h - 3, w, 3); }, 64, 64), roughness: .8, side: THREE.DoubleSide });
  const winBand = new THREE.MeshStandardMaterial({ map: kgTex('mnWin', (g, w, h) => { g.fillStyle = '#ddd2bb'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b3236'; g.fillRect(w * .18, h * .18, w * .64, h * .64); }, 64, 64), roughness: .7, side: THREE.DoubleSide });
  const corn = new THREE.MeshStandardMaterial({ color: 0xd8cdb5, roughness: .8, side: THREE.DoubleSide }), roofM = new THREE.MeshStandardMaterial({ color: 0x8f9091, roughness: .9, side: THREE.DoubleSide }), green = new THREE.MeshStandardMaterial({ color: 0x2a9466, roughness: .5 });
  for (const [P, H, nm] of [[PS, 30.8, 'S'], [PN, 22.4, 'N']]) {
    buildFacadeBldg({ name: 'Mina' + nm, vols: [{ poly: P, y0: 0, y1: base, parapet: 0, floors: [{ h: 5.2, kind: 'shop' }, { h: 4.8 }], skin: { glass: 0xa9bec0, wall: 0xeceae3, mull: 0x2a9466, spand: .55, head: .7, pitch: 3.4, mullW: .28, mullD: .14, recess: .2, lit: .85, glow: 0xffefd6, minLen: 1.0, hbar: true }, seed: nm === 'S' ? 171 : 172 }] });
    cceWallBand(grp, P, base, H - 2.2, rib, .62, 3.0); cceWallBand(grp, P, H - 2.2, H - .6, winBand, 1.55, 1.6); cceWallBand(grp, kgOffsetPoly(P, .25), H - .6, H + .6, corn, 4, 4);
    { const sh = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))); const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); const r = new THREE.Mesh(g, roofM); r.position.y = G + H + .6; grp.add(r); }
    { const sh = new THREE.Shape(kgOffsetPoly(P, .6).map(([x, z]) => new THREE.Vector2(x, -z))); sh.holes.push(new THREE.Path(P.map(([x, z]) => new THREE.Vector2(x, -z)))); const g = new THREE.ExtrudeGeometry(sh, { depth: .45, bevelEnabled: false }); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, green); m.position.y = G + base - .1; grp.add(m); } }
  // 모서리 가운데 아치형 세로 유리창(12~27m) + 'mina' 입구 간판
  { const m = arc[6], m2 = arc[7], tx = m2[0] - m[0], tz = m2[1] - m[1], L = Math.hypot(tx, tz), nx = tz / L * fkPolyOrient(PS), nz = -tx / L * fkPolyOrient(PS); const ry = Math.atan2(nx, nz);
    const gm = new THREE.MeshStandardMaterial({ color: 0x5f7a86, roughness: .1, metalness: .6, emissive: 0xffe9c8, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(gm);
    const sh = new THREE.Shape(); sh.moveTo(-2.3, 0); sh.lineTo(2.3, 0); sh.lineTo(2.3, 13); sh.absarc(0, 13, 2.3, 0, Math.PI, false); sh.lineTo(-2.3, 0);
    const w = new THREE.Mesh(new THREE.ShapeGeometry(sh, 16), gm); w.position.set(m[0] + nx * .08, G + 12.5, m[1] + nz * .08); w.rotation.y = ry; grp.add(w);
    const fr = new THREE.MeshStandardMaterial({ color: 0x3b4246, metalness: .5 }); for (const dx of [-1.15, 0, 1.15]) { const b = new THREE.Mesh(new THREE.BoxGeometry(.1, 14.5, .12), fr); b.position.set(m[0] + nx * .12 + Math.cos(ry) * dx, G + 12.5 + 7.25, m[1] + nz * .12 - Math.sin(ry) * dx); b.rotation.y = ry; grp.add(b); }
    for (let y = 1.5; y < 15; y += 1.5) { const b = new THREE.Mesh(new THREE.BoxGeometry(4.6, .08, .12), fr); b.position.set(m[0] + nx * .12, G + 12.5 + y, m[1] + nz * .12); b.rotation.y = ry; grp.add(b); }
    const bd = new THREE.Mesh(new THREE.BoxGeometry(7, 1.6, .25), new THREE.MeshStandardMaterial({ color: 0xd8cdb5, roughness: .7 })); bd.position.set(m[0] + nx * .5, G + 7.2, m[1] + nz * .5); bd.rotation.y = ry; grp.add(bd);
    ntText('mina', '#4a4038', .8, m[0] + nx * .65, 7.2, m[1] + nz * .65, nx, nz, { font: '"Helvetica Neue",Arial,sans-serif', w: 500, d: .05 }); }
  // 원통형 유리 계단탑: 높은 동 남쪽 면 동쪽 끝
  { const x = 721.4 - .28 * 1.4 + .96 * .3, z = 125.0 - .96 * 1.4 - .28 * .3, H = 33.5, gm = new THREE.MeshStandardMaterial({ color: 0x3e5560, roughness: .1, metalness: .7, emissive: 0xffe9c8, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(gm);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, H, 24), gm); c.position.set(x, G + H / 2, z); c.castShadow = true; grp.add(c);
    for (let y = 2; y < H; y += 3.2) { const r = new THREE.Mesh(new THREE.TorusGeometry(2.32, .06, 4, 28), new THREE.MeshStandardMaterial({ color: 0x8a9298, metalness: .6 })); r.rotation.x = Math.PI / 2; r.position.set(x, G + y, z); grp.add(r); } addCollider(x, z, 2.5); }
  // 남쪽 면 브랜드 판(사진 판독분만, 모서리 쪽부터): 위줄 UNIQLO·GU·LoFt / 아래줄 adidas·Seria — 글자판이 아니라 Wikimedia Commons의 공식 로고 파일을 판 앞면에 입힘
  { const nx = -.280, nz = -.960, ry = Math.atan2(nx, nz); const at = s => [E[0] + u2[0] * s + nx * .3, E[1] + u2[1] * s + nz * .3];
    const brands = [['9/92/UNIQLO_logo.svg/960px-UNIQLO_logo.svg.png', '#e60012', null, 3, 23.5], ['e/e9/GU_logo.svg/960px-GU_logo.svg.png', '#1a2f8a', null, 7.4, 23.5], ['c/ca/The_loft_corp_logo.svg/960px-The_loft_corp_logo.svg.png', '#ffd200', null, 11.8, 23.5], ['2/20/Adidas_Logo.svg/960px-Adidas_Logo.svg.png', '#1d2b5e', '#ffffff', 3, 18.2], ['1/17/Seria_logo.svg/960px-Seria_logo.svg.png', '#ffffff', null, 7.4, 18.2]];
    for (const [src, bg, tint, s, y] of brands) { const p = at(s); const side = new THREE.MeshStandardMaterial({ color: new THREE.Color(bg).multiplyScalar(.75), roughness: .5 });
      const front = new THREE.MeshStandardMaterial({ color: new THREE.Color(bg), roughness: .45, emissive: 0xffffff, emissiveIntensity: 0 }); (world.heroNight = world.heroNight || []).push(front);
      const b = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, .22), [side, side, side, side, front, side]); b.position.set(p[0], G + y, p[1]); b.rotation.y = ry; grp.add(b);
      loadLogo(src).then(im => { if (!im) return; const t = heroLogoCanvas(im, 512, 512, bg, (src.includes('UNIQLO') || src.includes('GU_') || src.includes('loft')) ? 0 : .1, tint); t.flipY = true; front.map = t; front.emissiveMap = t; front.color.set(0xffffff); front.needsUpdate = true; }); } }
}
// ------------------------------------------------------------ 찻길을 막는 PLATEAU 덩어리 통로 뚫기
//  PLATEAU는 도로 위 연결통로·아케이드 지붕·필로티 건물을 땅에서부터 꽉 찬 덩어리로 만든 곳이 많아, 실제로는 지나갈 수 있는 찻길이 벽으로 막힘.
//  타일이 로드될 때 건물(batch)의 바닥면이 OSM 차도(주행 가능 등급) 위에 3점(6m) 이상 걸치면: 차도 폭 + 0.6m 안쪽, 높이 5.2m 아래의 면을 잘라내고
//  잘린 자리에 천장(5.2m)과 좌우 벽을 붙임 → 위층(연결통로·건물)은 그대로 남고 아래로 차가 지나감. 5.8m보다 낮은 지붕·캐노피는 도로 위 부분만 걷어냄.
const CUT = { grid: null, pending: [], LIFT: 5.2, mat: null };
function cutSetRoads(roads, X, Z) {
  const segs = []; for (const r of roads) { if (r.c > 6 || r.s === 'parking_aisle' || r.s === 'drive-through' || (r.y || 0) < 0 || r.b) continue;
    for (let i = 1; i < r.n.length; i++) { const ax = X(r.n[i - 1]), az = Z(r.n[i - 1]), bx = X(r.n[i]), bz = Z(r.n[i]), L = Math.hypot(bx - ax, bz - az); if (L < .1) continue; segs.push({ ax, az, bx, bz, L, ux: (bx - ax) / L, uz: (bz - az) / L, hw: Math.max(r.hw, 2.6) + .6 }); } }
  const grid = new Map(); for (const s of segs) { const x0 = Math.floor((Math.min(s.ax, s.bx) - s.hw) / 40), x1 = Math.floor((Math.max(s.ax, s.bx) + s.hw) / 40), z0 = Math.floor((Math.min(s.az, s.bz) - s.hw) / 40), z1 = Math.floor((Math.max(s.az, s.bz) + s.hw) / 40);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) { const k = gx + ',' + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); } }
  CUT.grid = grid; CUT.mat = new THREE.MeshStandardMaterial({ color: 0x8d8a85, roughness: .9, side: THREE.DoubleSide });
  const p = CUT.pending; CUT.pending = []; for (const o of p) { try { cutRoadPassages(o); o.geometry.computeBoundsTree(); } catch (e) { console.warn('cut', e); } }
}
function cutRoadPassages(o) {
  if (!CUT.grid) { CUT.pending.push(o); return; } CUT.n = (CUT.n || 0) + 1;
  const g = o.geometry, P = g.attributes.position, B = g.attributes._batchid; if (!B || !g.index) return;
  o.updateWorldMatrix(true, false); const e = o.matrixWorld.elements;
  const W = i => [e[0] * P.getX(i) + e[4] * P.getY(i) + e[8] * P.getZ(i) + e[12], e[1] * P.getX(i) + e[5] * P.getY(i) + e[9] * P.getZ(i) + e[13], e[2] * P.getX(i) + e[6] * P.getY(i) + e[10] * P.getZ(i) + e[14]];
  g.computeBoundingBox(); const bb = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
  const cand = new Set(); for (let gx = Math.floor(bb.min.x / 40); gx <= Math.floor(bb.max.x / 40); gx++) for (let gz = Math.floor(bb.min.z / 40); gz <= Math.floor(bb.max.z / 40); gz++) { const L = CUT.grid.get(gx + ',' + gz); if (L) for (const s of L) cand.add(s); }
  if (!cand.size) return; const SG = [...cand];
  const segAt = (x, z, pad = 0) => { for (const s of SG) { const t = (x - s.ax) * s.ux + (z - s.az) * s.uz; if (t < -s.hw * .3 || t > s.L + s.hw * .3) continue; const d = Math.abs((x - s.ax) * s.uz - (z - s.az) * s.ux); if (d < s.hw + pad) return s; } return null; };
  // 건물별 바닥 높이·바닥 삼각형
  const idx = g.index.array, NT = idx.length / 3, bot = new Map(), top = new Map();
  for (let i = 0; i < P.count; i++) { const b = B.getX(i), y = W(i)[1]; if (!(bot.get(b) <= y)) bot.set(b, y); if (!(top.get(b) >= y)) top.set(b, y); }
  const ground = new Map(); for (let t = 0; t < NT; t++) { const a = idx[t * 3], b = B.getX(a), y0 = bot.get(b) + 1.2; const A = W(a), Bq = W(idx[t * 3 + 1]), C = W(idx[t * 3 + 2]); if (A[1] < y0 && Bq[1] < y0 && C[1] < y0) { if (!ground.has(b)) ground.set(b, []); ground.get(b).push([A[0], A[2], Bq[0], Bq[2], C[0], C[2]]); } }
  const inTris = (T, x, z) => { for (const t of T) { const d1 = (x - t[2]) * (t[1] - t[3]) - (t[0] - t[2]) * (z - t[3]), d2 = (x - t[4]) * (t[3] - t[5]) - (t[2] - t[4]) * (z - t[5]), d3 = (x - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (z - t[1]); if (!(((d1 < 0) || (d2 < 0) || (d3 < 0)) && ((d1 > 0) || (d2 > 0) || (d3 > 0)))) return true; } return false; };
  // 도로 중심선 표본이 바닥 안에 3점 이상 → 대상
  const target = new Map(); // batch → {segs:Set}
  for (const [b, T] of ground) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const t of T) for (let k = 0; k < 6; k += 2) { x0 = Math.min(x0, t[k]); x1 = Math.max(x1, t[k]); z0 = Math.min(z0, t[k + 1]); z1 = Math.max(z1, t[k + 1]); }
    let hits = 0; const ss = new Set(); for (const s of SG) { for (let d = 0; d <= s.L; d += 2) { const x = s.ax + s.ux * d, z = s.az + s.uz * d; if (x < x0 || x > x1 || z < z0 || z > z1) continue; if (inTris(T, x, z)) { hits++; ss.add(s); } } }
    if (hits >= 3) target.set(+b, { segs: ss, T, gy: bot.get(+b), h: top.get(+b) - bot.get(+b) }); }
  if (!target.size) return; CUT.hit = (CUT.hit || 0) + target.size;
  { const gm = gmlOf(o); for (const [b, tg] of target) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, ar = 0; for (const t of tg.T) { for (let k = 0; k < 6; k += 2) { x0 = Math.min(x0, t[k]); x1 = Math.max(x1, t[k]); z0 = Math.min(z0, t[k + 1]); z1 = Math.max(z1, t[k + 1]); } ar += Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2; }
    (CUT.log = CUT.log || []).push({ id: gm && gm[b], h: +tg.h.toFixed(1), c: [Math.round((x0 + x1) / 2), Math.round((z0 + z1) / 2)], ext: [Math.round(x1 - x0), Math.round(z1 - z0)], ar: Math.round(ar), segs: tg.segs.size }); } }
  // 고가도로(도시고속 등)를 PLATEAU가 땅까지 꽉 찬 띠로 만든 경우: 길고 가늘고, 바닥의 40% 이상이 차도 위 → 상판(두께 2m)만 남기고 아래 전부 걷어내고 교각을 세움
  for (const [b, tg] of target) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, ar = 0; for (const t of tg.T) { for (let k = 0; k < 6; k += 2) { x0 = Math.min(x0, t[k]); x1 = Math.max(x1, t[k]); z0 = Math.min(z0, t[k + 1]); z1 = Math.max(z1, t[k + 1]); } ar += Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2; }
    const D = Math.hypot(x1 - x0, z1 - z0); if (!(tg.h > 6 && tg.h < 17 && D > 60 && ar / (D * D) < .3)) continue;
    let n = 0, on = 0; for (let x = x0; x <= x1; x += 2.5) for (let z = z0; z <= z1; z += 2.5) { if (!inTris(tg.T, x, z)) continue; n++; if (segAt(x, z)) on++; }
    if (n && on / n >= .4) { tg.via = true; tg.segs = new Set(SG); } }
  // 삼각형 잘게 나눠서 통로 안·5.2m 아래 조각 제거 (모든 속성 보간)
  const attrs = Object.entries(g.attributes), add = attrs.map(() => []), newIdx = []; let nv = P.count;
  const GET = ['getX', 'getY', 'getZ', 'getW']; // PLATEAU 속성은 인터리브(InterleavedBufferAttribute)라 .array를 직접 읽으면 다른 속성 값이 섞임 → 반드시 getX/Y/Z/W로 읽음
  const vtx = (i) => attrs.map(([, at]) => { const v = []; for (let k = 0; k < at.itemSize; k++) v.push(at[GET[k]](i)); return v; });
  const mix = (a, b) => a.map((arr, j) => attrs[j][0] === '_batchid' ? arr.slice() : arr.map((v, k) => (v + b[j][k]) / 2));
  const push = v => { v.forEach((arr, j) => add[j].push(...arr)); return nv++; };
  const wpos = v => { const p = v[attrs.findIndex(a => a[0] === 'position')]; return [e[0] * p[0] + e[4] * p[1] + e[8] * p[2] + e[12], e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13], e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]]; };
  const keepTri = [];
  for (let t = 0; t < NT; t++) { const ia = idx[t * 3], ib = idx[t * 3 + 1], ic = idx[t * 3 + 2], b = B.getX(ia), tg = target.get(b); if (!tg) { keepTri.push(ia, ib, ic); continue; }
    const lift = tg.via ? tg.h - 2 : tg.h < CUT.LIFT + .6 ? 1e9 : CUT.LIFT; const segs = [...tg.segs];
    const inC = tg.via ? () => true : (x, z) => { for (const s of segs) { const tt = (x - s.ax) * s.ux + (z - s.az) * s.uz; if (tt < -2 || tt > s.L + 2) continue; if (Math.abs((x - s.ax) * s.uz - (z - s.az) * s.ux) < s.hw) return true; } return false; };
    const A = W(ia), Bv = W(ib), C = W(ic); const mnx = Math.min(A[0], Bv[0], C[0]), mxx = Math.max(A[0], Bv[0], C[0]), mnz = Math.min(A[2], Bv[2], C[2]), mxz = Math.max(A[2], Bv[2], C[2]), mny = Math.min(A[1], Bv[1], C[1]);
    if (mny - tg.gy > lift || (!tg.via && !segs.some(s => mxx > Math.min(s.ax, s.bx) - s.hw && mnx < Math.max(s.ax, s.bx) + s.hw && mxz > Math.min(s.az, s.bz) - s.hw && mnz < Math.max(s.az, s.bz) + s.hw))) { keepTri.push(ia, ib, ic); continue; }
    const rec = (va, vb, vc, ia2, ib2, ic2, depth) => { const pa = wpos(va), pb = wpos(vb), pc = wpos(vc); const L = Math.max(Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]), Math.hypot(pb[0] - pc[0], pb[1] - pc[1], pb[2] - pc[2]), Math.hypot(pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]));
      const cx = (pa[0] + pb[0] + pc[0]) / 3, cy = (pa[1] + pb[1] + pc[1]) / 3, cz = (pa[2] + pb[2] + pc[2]) / 3;
      if (L > 1.4 && depth < 9) { const vab = mix(va, vb), vbc = mix(vb, vc), vca = mix(vc, va); const iab = push(vab), ibc = push(vbc), ica = push(vca); rec(va, vab, vca, ia2, iab, ica, depth + 1); rec(vab, vb, vbc, iab, ib2, ibc, depth + 1); rec(vca, vbc, vc, ica, ibc, ic2, depth + 1); rec(vab, vbc, vca, iab, ibc, ica, depth + 1); return; }
      if (cy - tg.gy < lift && inC(cx, cz)) return; // 통로 안 → 제거
      newIdx.push(ia2, ib2, ic2); };
    rec(vtx(ia), vtx(ib), vtx(ic), ia, ib, ic, 0); }
  // 기존 geometry를 고쳐 쓰지 않고 새 BufferGeometry로 교체: 이미 한 번 그려진 메시는 WebGL 쪽 속성 바인딩(VAO)이 옛 인터리브 버퍼를 계속 물고 있어
  //  외벽 셰이더에서 메시 전체가 안 그려지는 일이 생김(실측: 같은 데이터를 새 메시로 만들면 정상) → 항상 새 geometry
  const NG = new THREE.BufferGeometry();
  attrs.forEach(([name, at], j) => { const n0 = at.count, k0 = at.itemSize, tot = n0 * k0 + add[j].length; let arr = new Float32Array(tot); for (let i = 0; i < n0; i++) for (let k = 0; k < k0; k++) arr[i * k0 + k] = at[GET[k]](i); arr.set(add[j], n0 * k0);
    if (name === '_batchid') arr = Uint16Array.from(arr); // 정수 배열 유지(Float32·Uint32는 외벽 셰이더에서 깨짐)
    NG.setAttribute(name, new THREE.BufferAttribute(arr, k0, false)); });
  const all = keepTri.concat(newIdx); NG.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(all, 1) : new THREE.Uint16BufferAttribute(all, 1)); NG.computeBoundingSphere(); NG.computeBoundingBox();
  try { g.disposeBoundsTree && g.disposeBoundsTree(); } catch (e) {} o.geometry = NG; g.dispose();
  // 통로 천장 + 좌우 벽(건물 바닥 안쪽만)
  const pos = []; const q = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  const pier = [];
  for (const [b, tg] of target) { if (!tg.via) continue; const yd = tg.gy + tg.h - 2; for (const t of tg.T) pos.push(t[0], yd, t[1], t[2], yd, t[3], t[4], yd, t[5]);
    // 교각: 바닥 삼각형 무게중심 중 차도 밖인 곳, 서로 22m 이상 떨어지게
    for (const t of tg.T) { const cx = (t[0] + t[2] + t[4]) / 3, cz = (t[1] + t[3] + t[5]) / 3; if (segAt(cx, cz, 1) || pier.some(p => Math.hypot(p[0] - cx, p[1] - cz) < 22)) continue; pier.push([cx, cz, tg.gy, yd]); } }
  for (const [x, z, y0, y1] of pier) { const r = 1.1; q([x - r, y0, z - r], [x + r, y0, z - r], [x + r, y1, z - r], [x - r, y1, z - r]); q([x + r, y0, z + r], [x - r, y0, z + r], [x - r, y1, z + r], [x + r, y1, z + r]); q([x - r, y0, z + r], [x - r, y0, z - r], [x - r, y1, z - r], [x - r, y1, z + r]); q([x + r, y0, z - r], [x + r, y0, z + r], [x + r, y1, z + r], [x + r, y1, z - r]); }
  for (const [b, tg] of target) { if (tg.via || tg.h < CUT.LIFT + .6) continue; const y0 = tg.gy, y1 = tg.gy + CUT.LIFT;
    for (const s of tg.segs) { const nx = s.uz, nz = -s.ux, st = 1.4;
      for (let d = -2; d < s.L + 2; d += st) { for (let o2 = -s.hw; o2 < s.hw - 1e-6; o2 += st) { const o3 = Math.min(o2 + st, s.hw), cx = s.ax + s.ux * (d + st / 2) + nx * (o2 + o3) / 2, cz = s.az + s.uz * (d + st / 2) + nz * (o2 + o3) / 2; if (!inTris(tg.T, cx, cz)) continue;
          const p = (dd, oo) => [s.ax + s.ux * dd + nx * oo, y1, s.az + s.uz * dd + nz * oo]; q(p(d, o2), p(d + st, o2), p(d + st, o3), p(d, o3)); }
        for (const sg of [-1, 1]) { const oo = sg * s.hw, cx = s.ax + s.ux * (d + st / 2) + nx * oo * .98, cz = s.az + s.uz * (d + st / 2) + nz * oo * .98; if (!inTris(tg.T, cx, cz)) continue;
          const a = [s.ax + s.ux * d + nx * oo, y0, s.az + s.uz * d + nz * oo], bq = [s.ax + s.ux * (d + st) + nx * oo, y0, s.az + s.uz * (d + st) + nz * oo]; q(a, bq, [bq[0], y1, bq[2]], [a[0], y1, a[2]]); } } } }
  if (pos.length) { const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cg.computeVertexNormals(); const m = new THREE.Mesh(cg, CUT.mat); m.receiveShadow = true; scene.add(m); o.userData.cutMesh = m; }
}
// ------------------------------------------------------------ 天神 中心 블록 바로잡기 (사용자 지적 + 스트리트뷰 2024-11·2026-08 사진, OSM 2026-12 외곽선)
//  ① 예전 tenjin.glb는 OSM 'PARCO' 외곽(way 792115912)을 그대로 써서 ソラリアステージ(천신2-11-3, 같은 외곽의 남쪽 절반 = building:part 810621746)까지
//     파르코로 만들고, きらめき通り 위 연결동(way 792115913, building:min_level 2)을 땅부터 꽉 찬 상자로 만들었음 → 두 조각을 숨기고 새로 만든다.
//  ② ソラリアステージ: 渡辺通り 쪽 면 — 남쪽 모서리 파란 유리 탑(뒤집힌 피라미드 모자), 베이지 석재 + 층마다 가로 띠창, 가운데 세로 유리 띠,
//     둥근 유리 기둥 3개, 'SOLARIA STAGE' 글자, 파란 '西鉄福岡(天神)駅' 글자, 1층 차양·西鉄電車のりば 입구. 높이 52.2m(PLATEAU 2024).
//  ③ きらめき通り 연결동: 1층은 찻길로 비우고(하부 6.5m), 어두운 천장 + 가로 줄 유리 상자 + 세로 핀 유리(사진).
//  ④ 岩田屋 본관↔신관: PLATEAU가 땅~29m 상자(bldg_e8206dbe)로 만든 것을 숨기고, OSM building=bridge(way 812763819) 자리에 높이가 다른 유리 다리 2개.
//     (다리 높이는 사진 비율로 잡은 추정: 아래 11~16m, 위 22~28.5m)
const TJ2_STAGE = [[735.6, -134.2], [728.2, -152.4], [724.5, -164.1], [712.4, -194.1], [702.5, -212.8], [683.5, -206.8], [665.8, -201.2], [669.0, -195.0], [674.5, -181.0], [678.2, -172.2], [689.3, -140.6], [696.6, -120.0]];
const TJ2_LINK = [[665.8, -201.2], [683.5, -206.8], [702.5, -212.8], [699.0, -222.5], [696.5, -231.3], [690.8, -229.9], [673.6, -225.8], [659.1, -222.3], [660.8, -219.6], [654.7, -218.3], [659.2, -211.2]];
const TJ2_IWABR = [[843.6, -253.3], [842.4, -258.6], [840.5, -265.8], [839.1, -271.1], [835.1, -270.0], [836.6, -264.4], [838.4, -257.4], [839.6, -252.3]];
const TJ2_SOLARIA_STAGE_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANcAAAAhCAYAAABKtj6xAAAUfElEQVR4nOzRIQvCABTE8d9hFFwTZMKiYd//k5hWLRbTQLC9MVjSFTEI4h+uPe64d6kqzyTZoUeLLW64VNX55XiFJB2OOGD2euC6aKi10D9vkSTf+GOSExrM2WNVDb+yXJIN9kuv+0dmmAAAAP//rNQxKwdQFAXw3zPIajIpRBmxiFVhsPgABrPNJ7CZlP7fQCajXQxmo9HoCyj9Ixy9egP1T0/c+d57zrnvvPPtc5VSpnCIXSyM6L/GUZLbEcQWsYcNrP6A+YArXCS56SZayjaW8IJXnCd56p0fsW8S+zhN8tE5M9NuU1pgPLfAuE/y+AvsLaw0HXXHWZJh5+wcdpIMevH+Ws0XB9jEMsbbysr/Dpc4SfLWOE60YK7VGwBjGP50x1LKesVLUj3wH7qqjjVUb81jtvEeJDn+0lffe7rp7vFKwfsnAAAA//+s1CEKAmEQBeCv7QnELjaDd7CaPIHBZLF6AJOYvISYRQSz0S4mLRaxGowysIL8sMsuGl57b+Z/758ZsVz5gkWTSx5GGeYfTa7rYp3wt1hgghHGmGGFxxfviP53vSJgl/RoV9GV1IuPioHu1NAMCnJ5Yo9hBFuhzibRN2u8YZwfmOwX/zX6xSG4VZiLVpJtHJ9AZFwFwT2UvCMW9oreHzw1MMWpwMsy4Wc41/Dzwv0NAAD//4JploUKEgpAEK5FsrQBSfwYAwNDEAMDgwgBj7FDA38Zkl4Qm5eAvtVI6v8iRyaZAVwHNauQBD0+RITPGQYGBhMC5ixHy5iiJLgBljF96JCxLIlMEyiFHQMDgz0J+pDxZTxugZnZTKGfQIX9CwLumIElzb4iyS8MDH8AAAAA//+CaV6DRfI8tPYphdJHoOJlUD2boXxQM8+DTI9qQZsU/6HNK0M8apFrR1DJrUhhIF+BmnWOBD3eRAcsA0MIHnOWIKn9QGzmAtVw0GYkiLOExhkL1P+4isVvFxkYGBYxMDDMZ2BgOAQtHEDimkh6Qc1HcjLXSzzumQZVc41M/4CanYvx2P2WgYHhEgMDw24GBoZwLJkLVGsS7xcGhv8AAAAA//+smD1qQlEQheeDV1lIwFVY2imB2NkFC92ChailC0ifDWQLSRZgY5Na0mYVdhZ2Rw6M8Hg+wvPhqe7PMNw792fOmSJ1xLTCGbeS3ms4qvVUF9g7PWeQV5JODXjoDSQ5LU+BjXmuDwsYS/pt468pgFEWbIwB4ExzaOFqn5+OqdOwNO6L+ZV7+Xng0ucR0cn2K9CTdHyg/zIm+fld4aLWUtJ32QiwVlkkm7jCFOqt4s9FkHVEFNn/i4jPik2t3gJcVJtltw+83BNX4CmlynPNtFnTzo9KkjNaE9ju41/DiPMFAAD//wIRvmg5bh2BEmALVF0HlUtKWH8GlFFlaFlzMTAwTEbzM1F+wVJzpaHJPUCTB/FZqFhzHUAzP5mGNVcHLr/iUE9MXxNW64LwfBLcEormlskk6AUVdKABOPSaBdSHx9t8RzIDveY6TlDf//8MAAAAAP//YoJqRAa78ZQAvdBENPf///8VxJYcxID///+vZ2BgiIIO/W+kptlofmCFZmRkEAEdhiUViMHU////fysoshgYGB4imQGakkiikrvVof0OZBBODbNxAD4k4f/40gUDxP//8clDp2dAo2gwwEuCWyLQ+MGMjIzo6RYXmM7AwGCDJln5//9/LzJbKyAAGlzBDxgYGAAAAAD//wJlrs9oquyw6WJkZDSEDtOD2rwpZDoKL/j///9yaNvaiJGRsYwWdkCbs9JoYqCId6XU4P///7+BDu8jgwRKzYWCaCxi9tBmPS3AeyQzGaFD8HQHjIyMoAIMNFSODEDzp56E3AKdvgE1WZFByv///0G1Mm0BAwMDAAAA//8CZa5z0JFCGACV4i2MjIw8aLbD5lUiaeyqfGj7voGRkVGIBubH4RBHLx3JAtC5u1NIevUZGRnRMzNJADrPEopFDxsNa6+zaPxuRkZGCxxqaQmQ+5nIADSnihNAwwx93KDp////c+niagYGBgAAAAD//2L6////a2inDhlUg0aKGBkZOxkZGfUYGRkdoVUrqJ18iZYOgk5EguYgOBkYGAqoaTZ04tgPh7QvlgKFXIDchOLCMSFPCgAlag0c6vEmMgrAdugILgyAJq+PMzIyrmBkZHSBJl56AFyFoQcjI6MIHvtBTX/YoBUIgEaF6+nkZgYGBgYGAAAAAP//YoLSRdAhdWQgBxp2hw69boGKb6eTuxZDBzayqWwuaJ4KloFAo1sfkeSE8GQ8UgH6qBM/hebFo/Fhw98goA0a7aSSu+EAumIkHYtUOLTwuMDIyNjOyMioSW27YYCRkRE0Wglb7YPepwMVWgF4tGeg8Uuo6DTwShS8gIGBAQAAAP//Amcu6DIid+jyJmwAVi2vYmRknMvIyChLRYdigP////+GTrQKMTIy6lLRaOSm1QvoChLkJjF6f4lcgN6cZSLXIGhtGoQkdBradEauOcKo5G4U8P///83QGuABFmk9BgYG0KDWFUZGxrWMjIxONHACsr9A/p0IXvmAAFhrNWgz3BZJ6CLyUjtGRkZFRkZGY1DawoJNGBkZJQi4iweqVguLftB4gTgDAwMDAAAA///CNuzoCZ1U/og2dLmBgYFhDtJwuSuthoH/ow7N5/zHXNVA8lA8AwODFFQfzIydUPGjSGKgTC2Hxwz0ofgaHOrQJ+Wt0OSJHorHMgzdBhV/gyT2CDTkTMO44IMuJjhGYOIU5xA5dNDoG5LaNUTYextJ/TvoyDZobgzZTnUs+kAtEGQ18FVFUHnQMDyo5QJKD+gYJA4OYzxD8aD1hSC1oIIZXT+oVqv9//8/AwAAAP//wihR////v/3///+gTqQOtD0PG65cDB0lDIUOl+9iZGTEVy1TCm5A9cOaBX8pNC8cacEpA3QtIAN0AhEGWNBqCZIBtKZxQdL3Gtq0JhegD7TA3LsVSUwWy4ga1QCoZfP////u////W0GXRHXhmPDNYWRkpMo0CrQmBE1Qw8Be6IJd0FwfMsBWa4PSLjJA1wPqe4PSPig9oGOQOCh943UeVC1oSB5dP2hKh4eBgYEBAAAA///C2Vz5////4////y+BrsJggJY6DNAZelBHEdSUXA+df6EFgHWmYUPNeOdRiADImeYP0lzaSrSMi23ImxTQgtbHWkvu9gVGRkb0Iefb0NoDbC6acmyjiVQH////P/H//3/QgJMmdJ3eSTQ7/BgZGadQwV50/8D8C2qqIq+KD8MyuAIaL4ABUGsEtPAYGYDmOvEB0MJbSgAzAwMDAwAAAP//rJuxDQIxDEXzJXpqFmABxqBkCyjpGYERuJ6KkgkYAomamoIWo4d+kJUCHQe/SXWXXJKz/f3tUY83TDy+2zsoW5I0t/K9d2X8v3H3JtaLOvjnkjRthESqry/+lrOkU4rRiblnEdGmovvMszYfqni40mEoFs6aVhxqW4c97zWdD5d6HBG3H+brjYhAH91J6lzAvUnPruBh37QUZUiC42ehn5DwlVTD6EsioUJyCuCl8KiE9xVZACfsbo3b1pwReoNhhaMtGx77Cew7eizn2zoo1n4spZQnAAAA//8ipr3dBk3YtljkFkHlPGnQzmeF7he6gGYXyX0u6Do35DZ4AJp8JJp8Jw5z0Ptc1f8Rq8c3YOmDVOMwh6g+F9qyHVAJrIAmX4dmXxyt+l1EhDH6cilQDUdWnws6t4WzL4elHzoVTR65fw4aAMG7vIyBgUEYmsmwxj+WPtdJgmHy/z8DAAAA//8iZhTrFZQWxCIHmzeg1igbMhCCZjCY/ZTMqyD3W0AZk5uRkdEG1K4H0dDS5zeSmmAil0OJgOZ9oE019MXPoFqmlVwHQ5vbyAtNQX0cedBiYKi7LdFGOkEghlz7KAXQ5XDIu5LNQXOkZBqLPHcHSsx7QRsbQUueoMuejqOtIAEt/kZekoQ+xUJo/hK0a54UgNx3xw4YGBgAAAAA//8ipll4C0oroUv8////PiMj4x1QzQXy/P///3+R6Eh8QB4qBxvYIGs4m5GRETQgooYkxAqdR0POrOi7S5Why6TwrqeDzg2+xyK+nArLnqLR3CiFpWOO7m470Bq+////P2QYGNANHVGGuwe6jYNoAB0GRx4QAo+QQvuysDQAKiCR0y6oWQdaxQ/a6wYCyP4HqQPtMAbVPPQDDAwMAAAAAP//IibBXoHS2JbrM0CX+vBA9xpRE8BGfI6T4FZsAH15EBOWWpAJi/m4VgYgg7////9vQu6PQsFUKhQ0UWh8bJ1wdDezI23NGAiwD21wCHnLCrEANAKNvNwJ5EfQ4AloEA1EgzDouAf0hb/IhRloHxoycKB7WDAwMAAAAAD//yKYYP////8IWkL7Qc8cQAewUT1KVyGgA9io3UEoTXKzEOpectcM+kAP6sEHRKFy1WhqJpNpJxhAm6rKZGpHX81BT/AWbckUOWtDyd1FAGo9weIDVOAjj/jRej0sJmBgYAAAAAD//yKmWQgCC0GLHqHD2SvQ5GB9E0qHyuEAugLECTqY8YwCo9yQRtMYoPNN6O5HBqHQg2NAQAA6gLEcj3pYs2wadCMgbFoCtAETtLFwOpnuRq+11iLNN2IDGUjNaNBaULP///+fwqOeVoARrTYl6uAfGGBkZASNOiMv5QKN8oGawthaFqCmoTHSDgdQnws0wjgLtOmRkZERpA8296fCyMjo9///f1izkfaAgYEBAAAA//8idiRIAhpQt7HIwWbMJak48jQFamYYkhjJmyWhW9GRR5UiCKhHPyNjJ5o8zhUaWPS+xHUuCL7RQugEJvIhPr+IOF8EfdQQ62gnrTG0X/4HyR2gk7WIHi2EFuDI/oDrx+Fv9Pg4gCQHGmBClsN5PAADA4MZvvDDMlp4nmBY/v/PAAAAAP//IqofA93+PBVaAqShSVtDmwMvcWgnCTAyMipDF+yCMjL6NnCiAXSlBPIIHihidxHQvx86pwIDoNXfcvi1wMNoC9raTNA+pFoynA7KpMirvfdD55TwgdVocuGMjIxkr2ekAHgitWRAANZfJxagN+FBhSNOAN2g+hhJAWgkFdx6+P//P2iRAHLfC3Q8QD8Ow6gfVgwMDAAAAAD//2IisGwfGdRAS9kp0AwASsA60FGsDcSe/UcEWAdVkkmhOX5o0wfb/v///w6PegboSgrklf9MJC6KRV95nc/IyEjqMC/6yoT1hDT8////OtLADwOlmz9B52IQ0d9E1wPKVMXIzsIyuolPP6gbgLw1B1Q7ELNsDDS/iAyQ4wu0MBsZFDAyMoImi9EB1bo0cMDAwAAAAAD//6ycOwqAMBBEs0ez9DgeRuzE1k6s9Vq2IyMjLCvBSHxlAiGQ/85OOHnWEjerlP9WUatFRsZO1eMfnTGzSco5rwN7ZXPx3RIHIcccyosXFwD+mOXNeAyo5HbLBwpD+xzB40O/4yKsecQ3mhdFeo4YFPK+2QBQpiklnlqvm4qIaWAUoC8A8CbBTHpPb2a0WHn+96allE4AAAD//2KA5toX+I41Q2p72kEnW/9D579A9FIq9bPmQc3bhUMeuc8FGgnixGMWL1QNTD2oWSVEpDtACeoZWhvcEEe/CmNVPHQE8QeaOjMCfS5xqHgOmj68hwWhmakM7RfD9L4l1Fcjoi8DKuBkCagFLc+ahWV1iimaOpx9LqgZoG4Fsn5SDmtFXj0PwuZo8qD5SnT3geY6wTsgoIUCKX2u0wTd9f8/AwAAAP//YoLOZoPmqM6ADqBBX4gLnRU3hq4hO4g0eQerwgn1Y/AC0KQnIyPjIegqD5BZXkRoY4auXwP1LeKRcBxIDFpbIB9gsp1QkxAGoPNT69CEiV7MC93ZjX6sGKGhediwMbo9a7CoxWXvXaRpCwboMLgvsfrRAKyJD2qqXWZkZGwDrc+EHQoDXS0hw8jIWAidJEY/p6Ln////oH1nxAJQoQU/7Ae6dAp9rgofQO+bo89RggoL9AUBoNUsoL1ooAlq0DwYKfOSXKDWHl7MyCgHAAAA//9iwJKjQaM9J6DNI1Aiu4xFDaz2+ARlzwZtQyexdBSA9lFgo0szsR1DhqPmIhUHkug2FzTz70DFbQjVXEglHfrR4OFI8ig113/EfjPk9W2gGk2ARHen4RvtJMEc9P1Q/6EtlsvQ2uwiWi2EjEEFAuj4CHQz8dVcsOP6YDifRPeChu+R9YOWiqG0bKAtElA6xZV2kGt9QjUXTD1uzMDwHAAAAP//YoAGFqmJ9Sl0saoaNCPCxNdDZ9ixHjUNbTK5QWsWWEIClfSxRATgejIzFiiR8pAYWczQUShkc/SgJyAhizXiMSMcTS2o6c3xH/No7p9QsWo09cvIyBTiaBkUhNXIMEcOuuyM1LDuxWMmeuYCrZoHiYNqLORmNMj9KAuUiXQz7ARlGMZ63De0xgL1BfH5g5jMhR8zMLwHAAAA//9igDbzekg4K34Oev8FmpAuYMmA56En0p6GrvJAln8DPYiGqIQP7biSk7kWkhpRUPta0MyZguXs9AYCZqAf4lkDFV+JJPYeOhGKfikAWTu9kY4Hh+E6Ms3hgp749ZmIMD5O6EIN6MZHZD3gSxcYGBhAt4kgi6OspifBvaDRbGRzwLsp8PgNNJKIniFhGHTLCbJ60AQ1aemOgeE/AAAA//+cnT0KAjEQRjMHsLOyEqxEhG1svYMn8zLaWll4AO8gFjb+giDIw+eyTcyu7bIMmZlkMpnJ96V+QsgngBbimiYNTMzN4gX5/OoXzikiZlaa5m7VzfuGZ5XZaMB1Tk5G9ljEbVsgW1jZhNy/cw8ObJSsSw+NezJAVP6Cg/ZeD8vJ6GuHuzJA9O481w5NtS5G0qnjfZlWbP9pb0TEQP89jbiHtu+qZeSNPBNVLpCeso8GT9hni8RF2hPCG3TEN9iOqjOtB+zBROQ7VUayoa7jZK59+TSRg9+WJRtK0c68RT90RUfOjDWiwTYDt2Bo7XwWTGE4KaXrGwAA//8DABnPA09ufBi5AAAAAElFTkSuQmCC'; // 公式サイト solariastage.com 의 로고(logo.svg 안의 PNG, 215×33)
// ── 사진 기반 재모델링: 福岡PARCO 본관 · 岩田屋 본관/신관 (예전 tenjin.glb의 '사진 붙인 상자'를 교체). 삼각형은 벽 한 변당 2개 + 소수의 상자·원통만.
//  PARCO 본관(사용자 제공 스트리트뷰 2024-11·2026-08, 사진 2장): 흰 알루미늄 세로 패널, 天神交差点 쪽 둥근 모서리는 층이 보이는 유리, 1~2층 연녹색 유리 상점가.
//  岩田屋 본관(같은 사진): 큰 회백색 석재 패널, 1~2층 적갈색 석재 아케이드 + 차양, きらめき通り 쪽 북동 모서리 유리 원통.
//  岩田屋 신관: 유리 커튼월, 남동 모서리 물결치는 층 슬래브 + 물결 유리, 동쪽 면 흰 판(IWATAYA), 1층 유리 상점.
function tj3Line(grp, L, sg, y0, y1, mat, us = 3, vs = 3, off = 0) { const pos = [], uv = [], nrm = []; let acc = 0;
  for (let i = 0; i + 1 < L.length; i++) { const [x1, z1] = L[i], [x2, z2] = L[i + 1], l = Math.hypot(x2 - x1, z2 - z1); if (l < .05) continue; const nx = (z2 - z1) / l * sg, nz = -(x2 - x1) / l * sg, a = [x1 + nx * off, z1 + nz * off], b = [x2 + nx * off, z2 + nz * off];
    if (sg < 0) pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y0, a[1], b[0], y1, b[1], a[0], y1, a[1]); else pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1], a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]); const u0 = acc / us, u1 = (acc + l) / us, v0 = y0 / vs, v1 = y1 / vs; if (sg < 0) uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1); else uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1); for (let k = 0; k < 6; k++) nrm.push(nx, 0, nz); acc += l; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); const m = new THREE.Mesh(g, mat); m.position.y = groundY; m.castShadow = m.receiveShadow = true; grp.add(m); return m; }
function tj3Remodel(grp, collide, M) {
  const G = groundY; const T3 = (k, w, h, d) => kgTex(k, d, w, h);
  // 공용 텍스처(캔버스로 그림 — 사진 아님)
  const parcoPanel = T3('tj3ParcoPanel', 256, 256, (g, w, h) => { for (let i = 0; i < 3; i++) { const gr = g.createLinearGradient(i * w / 3, 0, (i + 1) * w / 3, h); const b = 236 - i * 5; gr.addColorStop(0, `rgb(${b},${b + 2},${b + 4})`); gr.addColorStop(1, `rgb(${b - 14},${b - 12},${b - 9})`); g.fillStyle = gr; g.fillRect(i * w / 3, 0, w / 3, h); }
    g.fillStyle = '#c9ced2'; for (let i = 0; i <= 3; i++) g.fillRect(i * w / 3 - 1, 0, 2, h); g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect(0, h - 2, w, 2); });
  const parcoGlass = T3('tj3ParcoGlass', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#a9c3cf'); gr.addColorStop(1, '#6f8d9c'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,248,232,.35)'; g.fillRect(0, h * .45, w, h * .4); g.fillStyle = '#eef1f2'; g.fillRect(0, 0, w, h * .12); for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); });
  const greenShop = T3('tj3GreenShop', 256, 256, (g, w, h) => { g.fillStyle = '#a7c8bf'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,250,236,.45)'; g.fillRect(0, h * .55, w, h * .45); g.fillStyle = '#dfe7e4'; g.fillRect(0, h * .48, w, 5); for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); g.fillStyle = '#5b6466'; g.fillRect(0, 0, 10, h); });
  const iwaStone = T3('tj3IwaStone', 256, 256, (g, w, h) => { g.fillStyle = '#d5d1c8'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.08)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 2); for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 2, h); { const rr = rng(77); for (let i = 0; i < 400; i++) { const c = rr() < .5 ? 0 : 255; g.fillStyle = `rgba(${c},${c},${c},.03)`; g.fillRect(rr() * w, rr() * h, 3, 3); } } });
  const iwaTop = T3('tj3IwaTop', 256, 128, (g, w, h) => { g.fillStyle = '#b9b5ad'; g.fillRect(0, 0, w, h); g.fillStyle = '#39434a'; g.fillRect(0, h * .3, w, h * .4); g.fillStyle = '#c8c4bc'; for (let x = 0; x < w; x += 64) g.fillRect(x, h * .3, 4, h * .4); });
  const iwaArcade = T3('tj3IwaArcade', 256, 256, (g, w, h) => { g.fillStyle = '#6a3c33'; g.fillRect(0, 0, w, h); g.fillStyle = '#28323a'; g.fillRect(w * .12, h * .22, w * .76, h * .78); g.fillStyle = 'rgba(255,240,215,.4)'; g.fillRect(w * .14, h * .55, w * .72, h * .45); g.fillStyle = '#7c4a3e'; g.fillRect(0, 0, w, h * .12); });
  const curtain = T3('tj3Curtain', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#8fa9b8'); gr.addColorStop(1, '#4f6b7c'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#2f3b44'; g.fillRect(0, h * .8, w, h * .2); g.fillStyle = 'rgba(220,226,230,.8)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); });
  const shopGlass = T3('tj3ShopGlass', 256, 256, (g, w, h) => { g.fillStyle = '#2d363b'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(255,244,222,.55)'; g.fillRect(6, h * .2, w - 12, h * .8); g.fillStyle = '#d9dcdc'; g.fillRect(0, 0, w, h * .14); g.fillRect(w / 2 - 2, h * .2, 4, h); });
  const mat = (t, r = .6, m = 0) => new THREE.MeshStandardMaterial({ map: t, roughness: r, metalness: m });
  const mPanel = mat(parcoPanel, .35, .25), mPGlass = mat(parcoGlass, .12, .35), mGreen = mat(greenShop, .15, .2), mIStone = mat(iwaStone, .8), mITop = mat(iwaTop, .7), mArc = mat(iwaArcade, .6), mCurt = mat(curtain, .12, .4), mShopG = mat(shopGlass, .3, .1); mIStone.color.set(0xe3d7c2); /* 사진의 베이지 석재 톤 */
  const mBrown = new THREE.MeshStandardMaterial({ color: 0x5c342c, roughness: .6 }), mSlab = new THREE.MeshStandardMaterial({ color: 0xf1f2f2, roughness: .4, metalness: .2 }), mWglass = new THREE.MeshStandardMaterial({ color: 0x7f98a6, roughness: .08, metalness: .45, side: THREE.DoubleSide });
  const sgOf = P => fkPolyOrient(P);
  // ── PARCO 본관 (OSM 福岡パルコ / PLATEAU bldg_bdf0d9e4, 47.6m)
  { const P = [[696.6, -120.0], [698.5, -116.2], [704.6, -97.4], [706.2, -93.1], [715.5, -63.1], [722.7, -43.0], [724.8, -40.2], [728.1, -37.3], [731.7, -35.8], [734.6, -34.8], [736.5, -35.0], [766.4, -43.1], [762.7, -53.7], [761.7, -57.1], [760.4, -60.6], [745.3, -104.8], [745.0, -106.3], [735.6, -134.2]], H = 47.6, sg = sgOf(P);
    const W = P.slice(0, 6), C = P.slice(5, 11), N = P.slice(10, 12), BK = P.slice(11).concat([P[0]]);
    tj3Line(grp, W, sg, 0, 8.6, mGreen, 4, 8.6, .15); tj3Line(grp, N, sg, 0, 8.6, mGreen, 4, 8.6, .15); tj3Line(grp, C, sg, 0, 8.6, mGreen, 4, 8.6, .15);
    tj3Line(grp, W, sg, 8.6, H, mPanel, 3.6, 3.6); tj3Line(grp, N, sg, 8.6, H, mPanel, 3.6, 3.6); tj3Line(grp, BK, sg, 0, H, mPanel, 3.6, 3.6); tj3Line(grp, C, sg, 8.6, H - 1.2, mPGlass, 3, 4.3, -.4); tj3Line(grp, C, sg, H - 1.2, H, mSlab, 4, 1.2, -.4);
    kgFlat(grp, P, M.roof, H, 6); collide(P, 0, H);
    // 1층 위 얇은 흰 띠(사진: 상점가 위 수평 라인)
    tj3Line(grp, W, sg, 8.6, 9.1, mSlab, 4, .5, .3); tj3Line(grp, N, sg, 8.6, 9.1, mSlab, 4, .5, .3); }
  // (岩田屋 본관 옛 석재 모델 삭제 — buildTenjinWest의 새 모델과 같은 자리에 겹쳐 외벽이 번갈아 보이며 깜빡였음)
  tj3IwatayaAnnex(grp); // 岩田屋 新館
}
function buildTenjinCore() {
  const G = groundY, grp = new THREE.Group(); grp.name = 'TenjinCore'; scene.add(grp);
  // 예전 GLB의 잘못된 조각 숨기기(충돌체에서도 빼기)
  { let n = 0; const t = () => { const r = world.tenjinHero; if (!r) { if (++n < 7200) setTimeout(t, 500); return; } const kill = []; r.traverse(o => { if (o.isMesh && /^(parco[NSA]|iwaMain|iwaNew|one)_/.test(o.name)) kill.push(o); }); for (const o of kill) { o.parent.remove(o); const i = colliders.indexOf(o); if (i >= 0) colliders.splice(i, 1); } world.tenjinFixed = true; }; t(); }
  const M = (c, r = .7, m = 0, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: r, metalness: m }, o));
  const tex = (k, w, h, draw, rx = 1, ry = 1) => { const t = kgTex(k, draw, w, h); return t; };
  // 베이지 석재 + 가로 띠창(층고 4.2m, 가로 3m 한 칸)
  const stoneT = tex('tj2Stone', 256, 360, (g, w, h) => { g.fillStyle = '#d8cebd'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(0,0,0,.05)'; for (let y = 0; y < h; y += 30) g.fillRect(0, y, w, 1); g.fillRect(w / 2, 0, 1, h);
    const wy = h * .55; g.fillStyle = '#34424d'; g.fillRect(0, wy, w, h * .36); const gr = g.createLinearGradient(0, wy, 0, wy + h * .36); gr.addColorStop(0, 'rgba(160,190,210,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, wy, w, h * .36);
    g.fillStyle = '#9a958d'; for (let x = 0; x < w; x += w / 2) g.fillRect(x, wy, 4, h * .36); g.fillStyle = '#c3b9a8'; g.fillRect(0, wy - 6, w, 6); });
  const topT = tex('tj2Top', 256, 256, (g, w, h) => { g.fillStyle = '#d3c9b8'; g.fillRect(0, 0, w, h); g.fillStyle = '#3a4852'; g.fillRect(w * .2, h * .3, w * .6, h * .45); g.fillStyle = '#e4dccf'; g.fillRect(0, 0, w, h * .1); });
  const shopT = tex('tj2Shop', 256, 256, (g, w, h) => { g.fillStyle = '#2b3338'; g.fillRect(0, 0, w, h); const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#6c7a83'); gr.addColorStop(1, '#a3a69f'); g.fillStyle = gr; g.fillRect(6, h * .18, w - 12, h * .78); g.fillStyle = '#2b3338'; g.fillRect(w / 2 - 3, h * .18, 6, h); g.fillStyle = '#e9e2cf'; g.fillRect(0, 0, w, h * .14); });
  const glassH = tex('tj2GlassH', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#9fb8c6'); gr.addColorStop(1, '#5f7c8e'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#e6eaec'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 7); g.fillStyle = 'rgba(230,234,236,.8)'; for (let x = 0; x < w; x += 128) g.fillRect(x, 0, 3, h); });
  const glassV = tex('tj2GlassV', 256, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#7f9fb4'); gr.addColorStop(1, '#3f5868'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = '#d7dde0'; for (let x = 0; x < w; x += 32) g.fillRect(x, 0, 5, h); g.fillStyle = 'rgba(215,221,224,.6)'; g.fillRect(0, 0, w, 4); });
  const towerT = tex('tj2Tower', 256, 256, (g, w, h) => { g.fillStyle = '#1f3954'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = '#6f93b0'; g.fillRect(0, y, w, 3); g.fillStyle = '#152a40'; g.fillRect(0, y + 3, w, 3); } });
  const mStone = M(0xffffff, .8, 0, { map: stoneT }), mTop = M(0xffffff, .8, 0, { map: topT }), mShop = M(0xffffff, .4, .1, { map: shopT }), mGlassH = M(0xffffff, .15, .35, { map: glassH }), mGlassV = M(0xffffff, .12, .4, { map: glassV });
  const mTower = M(0xffffff, .2, .45, { map: towerT }), mDark = M(0x24282c, .6, .3), mRoof = M(0x8f8d88, .9), mWhite = M(0xe9eaea, .45, .3), mCap = M(0x1e2a36, .45, .5), mSoff = M(0x2a2e33, .6, .2, { side: THREE.DoubleSide });
  const collide = (P, y0, h) => { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G + y0; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); };
  try { tj3Remodel(grp, collide, { roof: mRoof }); } catch (e) { console.warn('tj3', e); }
  // ── ソラリアステージ 몸체
  { const P = TJ2_STAGE, H = 52.2;
    cceWallBand(grp, kgOffsetPoly(P, .3), 0, 6.3, mShop, 4, 6.3); cceWallBand(grp, P, 6.3, 46.5, mStone, 3, 4.2); cceWallBand(grp, P, 46.5, 51.4, mTop, 3.2, 4.9); cceWallBand(grp, kgOffsetPoly(P, .25), 51.4, H, mWhite, 4, .8);
    kgFlat(grp, P, mRoof, H, 6); collide(P, 0, H);
    // 渡辺通り 쪽 면(남→북) 위치 함수
    const E = [[665.8, -201.2], [669.0, -195.0], [674.5, -181.0], [678.2, -172.2], [689.3, -140.6], [696.6, -120.0]]; const seg = []; let tot = 0; for (let i = 1; i < E.length; i++) { const l = Math.hypot(E[i][0] - E[i - 1][0], E[i][1] - E[i - 1][1]); seg.push([E[i - 1], E[i], l, tot]); tot += l; }
    const at = s => { for (const [a, b, l, s0] of seg) if (s <= s0 + l || s0 + l >= tot - 1e-6) { const t = Math.min(1, (s - s0) / l), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l; return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, ux, uz, nx: -uz, nz: ux }; } };
    const box = (s, w, y0, y1, d, mat, off = 0) => { const p = at(s); const b = new THREE.Mesh(new THREE.BoxGeometry(w, y1 - y0, d), mat); b.position.set(p.x + p.nx * (off + d / 2), G + (y0 + y1) / 2, p.z + p.nz * (off + d / 2)); b.rotation.y = Math.atan2(p.ux, p.uz) - Math.PI / 2; b.castShadow = b.receiveShadow = true; grp.add(b); return b; };
    // 1층 차양
    box(tot / 2, tot, 5.6, 6.1, 2.6, mWhite); box(tot / 2, tot, 5.1, 5.6, .3, mDark, 2.3);
    // 가운데 세로 유리 띠(사진: 남쪽 1/4 지점, 3층~최상층 아래)
    box(23, 7, 8.5, 46.5, .5, mGlassV, -.1);
    // 둥근 유리 기둥 3개
    for (const s of [47, 50.6, 54.2]) { const p = at(s); const c = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 38.5, 24, 1, false), mGlassV); c.position.set(p.x + p.nx * .8, G + 8.5 + 19.25, p.z + p.nz * .8); c.castShadow = true; grp.add(c); const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.65, .5, 24), mWhite); cap.position.set(c.position.x, G + 47.2, c.position.z); grp.add(cap); }
    // 西鉄電車のりば 입구 띠 + 글자
    { const p = at(64); const b = box(64, 11, 4.0, 5.0, .25, M(0x1f5aa6, .5), 2.6); ntText('西鉄電車のりば', '#ffffff', .62, p.x + p.nx * 2.9, 4.5, p.z + p.nz * 2.9, p.nx, p.nz, { d: .03, w: 700, font: '"Hiragino Sans","Noto Sans JP",sans-serif' }); }
    // 글자: SOLARIA STAGE(민트), 西鉄福岡(天神)駅(파랑)
    { const p = at(36); const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width * 6; c.height = im.height * 6; const g2 = c.getContext('2d'); g2.imageSmoothingQuality = 'high'; g2.drawImage(im, 0, 0, c.width, c.height); const m = logo3D(c, { h: 2.6, tint: '#57b39b', dayEI: .15 }); if (m) { const w = m.userData.w || 16; if (w > 17) m.scale.setScalar(17 / w); mountLogo(m, p.x + p.nx * .12, G + 42, p.z + p.nz * .12, p.nx, p.nz); } }; im.src = TJ2_SOLARIA_STAGE_LOGO; } // 공식 로고(문자 직접 입력 아님)
    { const p = at(72); ntText('西鉄福岡(天神)駅', '#1d4fa3', 3.0, p.x + p.nx * .12, 33.5, p.z + p.nz * .12, p.nx, p.nz, { d: .12, w: 800, font: '"Hiragino Sans","Noto Sans JP",sans-serif' }); }
    // 남쪽 모서리 탑(파란 유리 가로 루버 + 뒤집힌 피라미드 모자)
    { const p = at(4.6), cx = p.x - p.nx * 4.2, cz = p.z - p.nz * 4.2, ry = Math.atan2(p.ux, p.uz); const T = new THREE.Mesh(new THREE.BoxGeometry(9, 57, 9), mTower); T.position.set(cx, G + 28.5, cz); T.rotation.y = ry; T.castShadow = true; grp.add(T);
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(9.4, 6.6, 3.2, 4, 1), mCap); cone.position.set(cx, G + 58.6, cz); cone.rotation.y = ry + Math.PI / 4; grp.add(cone);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(13.3, .7, 13.3), mCap); lid.position.set(cx, G + 60.5, cz); lid.rotation.y = ry; grp.add(lid); collide([[cx - 5, cz - 5], [cx + 5, cz - 5], [cx + 5, cz + 5], [cx - 5, cz + 5]], 0, 60); } }
  // ── きらめき通り 연결동(1층은 찻길)
  { const P = TJ2_LINK, Y0 = 6.5, H = 20.2;
    const tris = triPoly([P]); const soff = meshFromTris(tris, mSoff, 4, G + Y0); grp.add(soff);
    cceWallBand(grp, P, Y0, Y0 + 1.1, mDark, 4, 1.1); cceWallBand(grp, kgOffsetPoly(P, .2), Y0 + 1.1, 12.8, mGlassH, 3, 5.7); cceWallBand(grp, kgOffsetPoly(P, -1.4), 12.8, H, mGlassV, 3, 7.4);
    kgFlat(grp, kgOffsetPoly(P, .2), mWhite, 12.8, 4); kgFlat(grp, kgOffsetPoly(P, -1.4), mRoof, H, 4); collide(P, Y0, H - Y0); }
  // ── 岩田屋 본관↔신관 유리 다리 2개
  { const P = TJ2_IWABR; for (const [y0, y1] of [[11, 16], [22, 28.5]]) { cceWallBand(grp, P, y0, y0 + .8, mWhite, 4, .8); cceWallBand(grp, P, y0 + .8, y1 - .8, mGlassH, 2.4, y1 - y0 - 1.6); cceWallBand(grp, P, y1 - .8, y1, mWhite, 4, .8);
      kgFlat(grp, P, mWhite, y1, 3); const b = meshFromTris(triPoly([P]), mSoff, 3, G + y0); grp.add(b); collide(P, y0, y1 - y0); } }
}
// ------------------------------------------------------------ 직접 만든 건물의 조각 합치기 (형상은 그대로, 그리는 횟수만 줄임)
//  같은 재질 객체를 쓰는 정적 조각들을 원래 위치·회전·크기 그대로 구워 한 메시로 묶는다. 꼭짓점·면은 하나도 바꾸지 않음.
//  제외: 움직이는 것(실측: 2초 동안 위치가 바뀐 것), world에서 따로 참조하는 것, 반투명(겹침 순서가 바뀔 수 있음), 여러 재질 메시, 인스턴스,
//        거울 변환(면 방향이 뒤집힘), 숨김 상태인 것. 재질은 같은 객체만 묶으므로 밤 조명·로고 등 재질 단위 변화는 그대로 적용됨.
const MERGE_GROUPS = ['TenjinCore', 'HAKATA_PLAZA', 'NCB_BLDG', 'Kego', 'Sumiyoshi', 'TenjinPark', 'CanalEast', 'DaimyoGC', 'Mina', 'HAKATA', 'KUSHIDA', 'ONE'];
// 처음 화면에 들어올 때 셰이더를 컴파일하느라 지도 이동 중 멈칫하던 문제: 장면 전체 재질을 미리 컴파일
function precompileAll() { try { const p = renderer.compileAsync ? renderer.compileAsync(scene, camera) : (renderer.compile(scene, camera), null); if (p && p.catch) p.catch(e => console.warn('precompile', e)); } catch (e) { console.warn('precompile', e); } }
async function mergeHeroGroups() {
  const roots = scene.children.filter(c => MERGE_GROUPS.includes(c.name) || /^FK_/.test(c.name));
  const ref = new Set(); const addRef = v => { if (v && v.isObject3D && !roots.includes(v)) v.traverse(o => ref.add(o)); }; // 건물 그룹 자체를 가리키는 참조(world.plaza 등)는 그룹 단위로만 쓰이므로 제외하지 않음
  for (const k in world) { const v = world[k]; if (Array.isArray(v)) v.forEach(addRef); else addRef(v); }
  const cands = []; const colSet = new Set(colliders); // 충돌용 메시는 그대로 둠
  const labels = new Set(POIS.map(p => p.label).filter(Boolean));
  const visit = (root, fn) => root === scene ? scene.children.forEach(o => { if (!o.children.length && !labels.has(o) && (!o.material || !o.material.map)) fn(o); }) : root.traverse(fn); // 씬 바로 아래 낱개 소품: 텍스처 없는 불투명 재질만
  roots.push(scene);
  for (const root of roots) { root.updateWorldMatrix(true, true); visit(root, o => { if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.merged || ref.has(o) || Array.isArray(o.material) || colSet.has(o)) return;
    const m = o.material; if (!m || m.transparent || m.isShaderMaterial || !o.visible) return; let vis = true; for (let p = o.parent; p && p !== root; p = p.parent) if (!p.visible) vis = false; if (!vis) return;
    if (o.onBeforeRender !== THREE.Mesh.prototype.onBeforeRender) return; cands.push({ o, root, m0: o.matrixWorld.clone() }); }); }
  await new Promise(r => setTimeout(r, 2000)); // 움직이는 조각 걸러내기
  const groups = new Map();
  for (const c of cands) { const o = c.o; if (!o.parent) continue; o.updateWorldMatrix(true, false); if (!o.matrixWorld.equals(c.m0)) continue;
    const rel = new THREE.Matrix4().copy(c.root.matrixWorld).invert().multiply(o.matrixWorld); if (rel.determinant() <= 0) continue;
    const g = o.geometry; const at = Object.keys(g.attributes).sort().map(k => k + g.attributes[k].itemSize + (g.attributes[k].isInterleavedBufferAttribute ? 'i' : '')).join(',');
    if (Object.keys(g.morphAttributes).length) continue; // (BoxGeometry 등의 groups는 단일 재질이면 그리기에 쓰이지 않으므로 무시)
    const key = c.root.uuid + '|' + o.material.uuid + '|' + o.castShadow + o.receiveShadow + '|' + o.renderOrder + '|' + o.layers.mask + '|' + at + '|' + (g.index ? 'i' : 'n');
    if (!groups.has(key)) groups.set(key, { root: c.root, mat: o.material, cast: o.castShadow, recv: o.receiveShadow, ro: o.renderOrder, items: [] });
    groups.get(key).items.push({ o, rel }); }
  let before = 0, after = 0; const oldGeoms = new Set();
  for (const G of groups.values()) { if (G.items.length < 2) continue;
    const parts = []; for (const { o, rel } of G.items) { const src = o.geometry; const g = new THREE.BufferGeometry();
      for (const k in src.attributes) { const a = src.attributes[k]; g.setAttribute(k, a.isInterleavedBufferAttribute ? a.clone() : new THREE.BufferAttribute(a.array.slice(0, a.count * a.itemSize), a.itemSize, a.normalized)); }
      if (src.index) g.setIndex(new THREE.BufferAttribute(src.index.array.slice(0, src.index.count), 1)); g.applyMatrix4(rel); parts.push(g); }
    let mg = null; try { mg = mergeGeometries(parts, false); } catch (e) { mg = null; } parts.forEach(p => p.dispose()); if (!mg) continue;
    const mm = new THREE.Mesh(mg, G.mat); mm.castShadow = G.cast; mm.receiveShadow = G.recv; mm.renderOrder = G.ro; mm.userData.merged = true; mm.matrixAutoUpdate = false; G.root.add(mm); mm.updateMatrix(); mm.updateMatrixWorld(true);
    for (const { o } of G.items) { oldGeoms.add(o.geometry); o.parent.remove(o); } before += G.items.length; after++; }
  // 더 이상 아무 데서도 안 쓰는 옛 형상만 GPU에서 해제
  const used = new Set(); scene.traverse(o => { if (o.geometry) used.add(o.geometry); }); for (const g of oldGeoms) if (!used.has(g)) g.dispose();
  console.log('mergeHeroGroups', before, '→', after);
  return [before, after];
}
// ------------------------------------------------------------ 상가 1층 전면: 실내가 보이는 쇼윈도 · 프레임 · 차양 · 노렌 · 등롱 · 입간판
const SF_KIND = ty => /convenience|supermarket|chemist|pharmacy|variety|cosmetics|alcohol|deli|kiosk/.test(ty) ? 0
  : /pub|bar|karaoke|nightclub/.test(ty) ? 2 : /cafe|bakery|pastry|confectionery|ice_cream/.test(ty) ? 3
  : /clothes|shoes|boutique|bag|jewelry|watches|fashion|optician|gift/.test(ty) ? 4 : /restaurant|fast_food|food_court/.test(ty) ? 1
  : /bank|dentist|clinic|doctors|hairdresser|beauty|copyshop|estate|office/.test(ty) ? 6 : /hotel|hostel|cinema|theatre/.test(ty) ? 7 : 5;
function sfDrawInterior(g, k, R, frame = true) { // 512x400 좌표계에 실내 원근 그림
  const CWd = 512, CHt = 400, x0 = 0;
  const persp = (x0, fl, col, back) => { // 바닥·뒷벽·천장 원근
    g.fillStyle = col.ceil; g.fillRect(x0, 0, CWd, CHt * .22);
    g.fillStyle = col.wall; g.fillRect(x0, CHt * .16, CWd, CHt * .6);
    const fg = g.createLinearGradient(0, CHt * .62, 0, CHt); fg.addColorStop(0, col.floor0); fg.addColorStop(1, col.floor1); g.fillStyle = fg; g.fillRect(x0, CHt * .62, CWd, CHt * .38);
    g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 2; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(x0 + CWd / 2 + (i - 4) * 30, CHt * .62); g.lineTo(x0 + CWd / 2 + (i - 4) * 140, CHt); g.stroke(); }
  };
  const lightsRow = (x0, col, n = 4) => { for (let i = 0; i < n; i++) { const lx = x0 + 40 + i * (CWd - 80) / (n - 1); const lg = g.createRadialGradient(lx, CHt * .1, 2, lx, CHt * .1, 70); lg.addColorStop(0, col); lg.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = lg; g.fillRect(lx - 70, 0, 140, CHt * .4); g.fillStyle = '#fff'; g.fillRect(lx - 28, CHt * .08, 56, 6); } };
  const person = (x, y, s, col) => { g.fillStyle = col; g.beginPath(); g.arc(x, y - 92 * s, 13 * s, 0, 7); g.fill(); g.beginPath(); g.moveTo(x - 20 * s, y - 75 * s); g.lineTo(x + 20 * s, y - 75 * s); g.lineTo(x + 16 * s, y - 20 * s); g.lineTo(x + 10 * s, y); g.lineTo(x - 10 * s, y); g.lineTo(x - 16 * s, y - 20 * s); g.closePath(); g.fill(); };
  const shelves = (x0, y0, w, h, rows, pal) => { g.fillStyle = '#d9dcdf'; g.fillRect(x0, y0, w, h); for (let r = 0; r < rows; r++) { const yy = y0 + 6 + r * (h - 8) / rows; g.fillStyle = '#9aa0a6'; g.fillRect(x0, yy + (h - 8) / rows - 5, w, 4); for (let xx = x0 + 3; xx < x0 + w - 6; xx += 7 + R() * 6) { g.fillStyle = pal[(R() * pal.length) | 0]; const ph = ((h - 8) / rows - 8) * (.5 + R() * .5); g.fillRect(xx, yy + (h - 8) / rows - 5 - ph, 5 + R() * 4, ph); } } };
  const P1 = ['#e33', '#fc3', '#3a6', '#36c', '#f80', '#fff', '#c3c', '#6cf', '#963'];
  {

    if (k === 0) { persp(x0, 0, { ceil: '#f4f6f7', wall: '#eef1f2', floor0: '#d8dcdc', floor1: '#c4c9c9' }); lightsRow(x0, 'rgba(255,255,255,.9)', 5);
      for (let i = 0; i < 4; i++) shelves(x0 + 14 + i * 124, CHt * .3, 108, CHt * .44, 5, P1); g.fillStyle = '#c8ccd0'; g.fillRect(x0 + 300, CHt * .58, 200, 60); person(x0 + 120, CHt * .9, 1.1, '#2c3440'); person(x0 + 380, CHt * .86, 1, '#4b5a6a'); }
    else if (k === 1) { persp(x0, 0, { ceil: '#3b2a1e', wall: '#a8784c', floor0: '#6a4a33', floor1: '#4a3323' }); lightsRow(x0, 'rgba(255,190,110,.85)', 4);
      g.fillStyle = '#5a3b26'; for (let i = 0; i < 3; i++) { g.fillRect(x0 + 40 + i * 160, CHt * .62, 110, 10); g.fillRect(x0 + 90 + i * 160, CHt * .64, 8, 50); }
      g.fillStyle = '#e9dcc6'; g.fillRect(x0 + 20, CHt * .2, 140, 70); g.fillStyle = '#2b2b2b'; g.font = '700 22px sans-serif'; g.fillText('おすすめ', x0 + 40, CHt * .2 + 30); g.fillText('定食  ¥980', x0 + 30, CHt * .2 + 58);
      person(x0 + 140, CHt * .78, .9, '#2a2a2a'); person(x0 + 300, CHt * .8, .95, '#6a5048'); person(x0 + 440, CHt * .76, .85, '#344'); }
    else if (k === 2) { persp(x0, 0, { ceil: '#140d0b', wall: '#3a2018', floor0: '#24140f', floor1: '#120a08' }); lightsRow(x0, 'rgba(255,140,60,.7)', 3);
      g.fillStyle = '#6b3a20'; g.fillRect(x0, CHt * .6, CWd, 26); for (let i = 0; i < 40; i++) { g.fillStyle = ['#8a5', '#c84', '#ddd', '#a33', '#ec6'][(R() * 5) | 0]; g.fillRect(x0 + 12 + i * 12, CHt * .32 - R() * 20, 7, 30 + R() * 20); }
      g.fillStyle = '#5a2a1a'; g.fillRect(x0, CHt * .44, CWd, 6); for (let i = 0; i < 5; i++) { g.fillStyle = 'rgba(255,60,40,.9)'; g.beginPath(); g.ellipse(x0 + 50 + i * 100, CHt * .12, 16, 24, 0, 0, 7); g.fill(); }
      person(x0 + 120, CHt * .74, .9, '#111'); person(x0 + 330, CHt * .76, .95, '#221a18'); }
    else if (k === 3) { persp(x0, 0, { ceil: '#e8dccb', wall: '#c9a67e', floor0: '#9a7452', floor1: '#7a5a3e' });
      for (let i = 0; i < 4; i++) { const lx = x0 + 70 + i * 120; g.strokeStyle = '#222'; g.beginPath(); g.moveTo(lx, 0); g.lineTo(lx, 60); g.stroke(); const lg = g.createRadialGradient(lx, 70, 2, lx, 70, 90); lg.addColorStop(0, 'rgba(255,210,140,.95)'); lg.addColorStop(1, 'rgba(255,210,140,0)'); g.fillStyle = lg; g.fillRect(lx - 90, 0, 180, 200); g.fillStyle = '#222'; g.beginPath(); g.moveTo(lx - 18, 74); g.lineTo(lx + 18, 74); g.lineTo(lx + 8, 58); g.lineTo(lx - 8, 58); g.fill(); }
      g.fillStyle = '#6b4a30'; g.fillRect(x0 + 260, CHt * .5, 240, 70); g.fillStyle = '#f3ede4'; g.fillRect(x0 + 270, CHt * .22, 220, 60); g.fillStyle = '#3a2a1e'; g.font = '700 24px sans-serif'; g.fillText('COFFEE  ¥450', x0 + 300, CHt * .22 + 38);
      g.fillStyle = '#4a3322'; for (let i = 0; i < 2; i++) g.fillRect(x0 + 40 + i * 110, CHt * .66, 80, 8); person(x0 + 80, CHt * .82, .9, '#3a3f48'); person(x0 + 380, CHt * .7, .85, '#f2f2f2'); }
    else if (k === 4) { persp(x0, 0, { ceil: '#fafafa', wall: '#f1efec', floor0: '#d8d2ca', floor1: '#bcb4aa' }); lightsRow(x0, 'rgba(255,250,240,.9)', 4);
      for (let r = 0; r < 2; r++) { g.fillStyle = '#888'; g.fillRect(x0 + 20 + r * 250, CHt * .36, 220, 4); for (let i = 0; i < 14; i++) { g.fillStyle = ['#1e2a3a', '#d8cfc2', '#7a2e2e', '#5b6b5a', '#e6e6e6', '#2b2b2b', '#a88a6a'][(R() * 7) | 0]; g.fillRect(x0 + 26 + r * 250 + i * 15, CHt * .37, 12, 70 + R() * 30); } }
      for (const mx of [x0 + 130, x0 + 390]) { g.fillStyle = '#ddd'; g.beginPath(); g.arc(mx, CHt * .52, 12, 0, 7); g.fill(); g.fillStyle = ['#203040', '#c9b9a0', '#8a2b2b'][(R() * 3) | 0]; g.fillRect(mx - 24, CHt * .56, 48, 80); g.fillStyle = '#333'; g.fillRect(mx - 18, CHt * .76, 36, 60); } }
    else if (k === 5) { persp(x0, 0, { ceil: '#f0f0ee', wall: '#e6e4df', floor0: '#cfccc5', floor1: '#b7b3ab' }); lightsRow(x0, 'rgba(255,255,250,.85)', 4);
      for (let i = 0; i < 3; i++) shelves(x0 + 20 + i * 165, CHt * .28, 145, CHt * .46, 4, ['#36c', '#c33', '#eee', '#999', '#fc3', '#3a6']); person(x0 + 250, CHt * .88, 1.05, '#303844'); }
    else if (k === 6) { persp(x0, 0, { ceil: '#f2f3f4', wall: '#dfe3e6', floor0: '#c9ced2', floor1: '#aeb4b9' }); lightsRow(x0, 'rgba(255,255,255,.85)', 5);
      g.fillStyle = '#7a8a99'; g.fillRect(x0 + 20, CHt * .5, CWd - 40, 50); g.fillStyle = '#e8eef3'; g.fillRect(x0 + 20, CHt * .46, CWd - 40, 12); for (let i = 0; i < 4; i++) person(x0 + 80 + i * 120, CHt * .52, .7, '#24303c');
      g.fillStyle = '#3d5a80'; for (let i = 0; i < 5; i++) g.fillRect(x0 + 40 + i * 95, CHt * .78, 60, 22); }
    else { persp(x0, 0, { ceil: '#2a2622', wall: '#5a5048', floor0: '#3a332d', floor1: '#221e1a' }); lightsRow(x0, 'rgba(255,215,160,.8)', 3);
      g.fillStyle = '#c9b48a'; g.fillRect(x0 + 160, CHt * .2, 190, 120); g.fillStyle = '#6b5a44'; g.fillRect(x0 + 120, CHt * .62, 270, 40); person(x0 + 255, CHt * .66, .8, '#111'); }
    if (frame) { // 유리: 반사 + 멀리언 + 자동문
    const rg = g.createLinearGradient(x0, 0, x0 + CWd, CHt); rg.addColorStop(0, 'rgba(255,255,255,.18)'); rg.addColorStop(.35, 'rgba(255,255,255,.03)'); rg.addColorStop(.55, 'rgba(255,255,255,.14)'); rg.addColorStop(1, 'rgba(255,255,255,.02)'); g.fillStyle = rg; g.fillRect(x0, 0, CWd, CHt);
    g.fillStyle = '#2a2d31'; g.fillRect(x0, 0, CWd, 8); g.fillRect(x0, CHt - 14, CWd, 14); g.fillRect(x0, 0, 8, CHt); g.fillRect(x0 + CWd - 8, 0, 8, CHt);
    g.fillRect(x0 + CWd * .33 - 3, 0, 6, CHt); g.fillRect(x0 + CWd * .67 - 3, 0, 6, CHt); g.fillRect(x0 + CWd * .5 - 2, CHt * .1, 4, CHt);
    g.fillRect(x0 + CWd * .33, CHt * .1, CWd * .34, 5);
    if (k !== 2 && k !== 7) { g.fillStyle = '#ffffff'; g.font = '700 15px sans-serif'; g.fillText(['自動ドア', '営業中', 'OPEN', 'OPEN', 'SALE', '営業中', 'ATM', ''][k], x0 + CWd * .5 - 26, CHt * .5); } }
  }
}
function sfInteriorAtlas(frame = true) {
  const CWd = 512, CHt = 400, c = document.createElement('canvas'); c.width = CWd * 4; c.height = CHt * 2; const g = c.getContext('2d');
  const R = rng(99);
  for (let k = 0; k < 8; k++) { g.save(); g.translate((k % 4) * CWd, Math.floor(k / 4) * CHt); g.beginPath(); g.rect(0, 0, CWd, CHt); g.clip(); sfDrawInterior(g, k, R, frame); g.restore(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false; return t;
}
// 통로 천장(2층 슬래브 밑면)·양옆 벽·천장 조명
function buildUnderpasses() {
  const P = [], C = [], E = [];
  const col = new THREE.Color();
  const quad = (arr, a, b, c2, d, cc, ca) => { for (const v of [a, b, c2, a, c2, d]) { arr.push(...v); if (ca) ca.push(cc.r, cc.g, cc.b); } };
  for (const u of UNDERPASS) {
    if (u[6] < 0) continue; // 컷 전용(통로 구조물 없음)
    let [ax, az, bx, bz, w, h, pad] = u; const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, nx = uz, nz = -ux;
    ax += ux * pad; az += uz * pad; const Li = L - pad * 2;
    const pt = (s, o, y) => [ax + ux * s + nx * o, y, az + uz * s + nz * o];
    col.set(0x8c8a86); quad(P, pt(0, -w, h), pt(Li, -w, h), pt(Li, w, h), pt(0, w, h), col, C); // 천장
    col.set(0x6f6c68); for (const sg of [-1, 1]) quad(P, pt(0, sg * w, 0), pt(Li, sg * w, 0), pt(Li, sg * w, h), pt(0, sg * w, h), col, C); // 옆벽
    col.set(0x3d3b38); for (const sg of [-1, 1]) quad(P, pt(0, sg * w, h - .45), pt(Li, sg * w, h - .45), pt(Li, sg * (w - .3), h), pt(0, sg * (w - .3), h), col, C); // 보
    for (let s0 = 1.5; s0 < Li - 1; s0 += 3.2) for (const o of [-w * .45, w * .45]) quad(E, pt(s0, o - .12, h - .02), pt(s0 + 1.4, o - .12, h - .02), pt(s0 + 1.4, o + .12, h - .02), pt(s0, o + .12, h - .02)); // 조명
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9, side: THREE.DoubleSide })); m.receiveShadow = true; cityGroup.add(m);
  const ge = new THREE.BufferGeometry(); ge.setAttribute('position', new THREE.Float32BufferAttribute(E, 3));
  cityGroup.add(new THREE.Mesh(ge, new THREE.MeshBasicMaterial({ color: 0xfff6e0, side: THREE.DoubleSide })));
}
// 캐널시티 하카타 — Hero asset (models/canalcity.glb). Blender로 생성: OSM 실측 외곽 9개 동 + PLATEAU 높이 + Commons 사진 기반 재질.
// 그랜드하얏트(필론·GRAND HYATT), 하얏트 저층부(정원 옥상), 센터워크·사우스·노스·비즈니스센터·워싱턴호텔, 운하·선플라자·스카이브리지·드럼(붉은 링+파란 캐노피).
function heroLogoCanvas(im, w, h, bg, pad = .08, tint) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  if (bg && !(tint && im)) { g.fillStyle = bg; g.fillRect(0, 0, w, h); } // 틴트할 땐 배경을 나중에(뒤에) 깔아야 로고만 물듦
  if (im) { const s = Math.min(w * (1 - 2 * pad) / im.width, h * (1 - 2 * pad) / im.height); const iw = im.width * s, ih = im.height * s; g.drawImage(im, (w - iw) / 2, (h - ih) / 2, iw, ih);
    if (tint) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = tint; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over'; if (bg) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = bg; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over'; } } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false; return t;
}
// 로고 이미지 → 입체 채널 레터: 알파 마스크 윤곽 추적(marching squares) → 외곽/구멍 판정 → ExtrudeGeometry.
// 앞면: 로고 원색(또는 지정 색) 텍스처, 옆면: 같은 색 계열을 어둡게(흰 글자는 알루미늄 회색). 뒷면(z=0)이 벽에 붙고 +z가 바깥.
function logo3D(im, o = {}) {
  const Hm = o.h || 3, D = o.depth || Math.max(.14, Hm * .09);
  const c0 = (o.crop || [0, 1])[0], c1 = (o.crop || [0, 1])[1], sw = im.width * (c1 - c0), sh = im.height;
  const MH = o.res || 120, pad = 4, MW = Math.max(8, Math.round(MH * sw / sh)), W = MW + pad * 2, Hh = MH + pad * 2;
  const mc = document.createElement('canvas'); mc.width = W; mc.height = Hh; const mg = mc.getContext('2d', { willReadFrequently: true });
  const drawAt = (g, k, dx, dy) => g.drawImage(im, im.width * c0, 0, sw, sh, pad * k + dx, pad * k + dy, MW * k, MH * k);
  if (o.bold) for (let a = 0; a < 12; a++) drawAt(mg, 1, Math.cos(a / 12 * 6.283) * o.bold, Math.sin(a / 12 * 6.283) * o.bold);
  drawAt(mg, 1, 0, 0);
  const md = mg.getImageData(0, 0, W, Hh).data, M = new Uint8Array(W * Hh);
  for (let i = 0; i < W * Hh; i++) M[i] = md[i * 4 + 3] > (o.alphaT || 110) ? 1 : 0;
  const v = (x, y) => (x < 0 || y < 0 || x >= W || y >= Hh) ? 0 : M[y * W + x];
  const nb = new Map(), K = (x2, y2) => (x2 + 4) * 65536 + (y2 + 4);
  const link = (a, b) => { if (!nb.has(a)) nb.set(a, []); if (!nb.has(b)) nb.set(b, []); nb.get(a).push(b); nb.get(b).push(a); };
  for (let y = -1; y < Hh; y++) for (let x = -1; x < W; x++) {
    const c = v(x, y) * 8 + v(x + 1, y) * 4 + v(x + 1, y + 1) * 2 + v(x, y + 1); if (c === 0 || c === 15) continue;
    const T = K(2 * x + 1, 2 * y), R = K(2 * x + 2, 2 * y + 1), B = K(2 * x + 1, 2 * y + 2), L = K(2 * x, 2 * y + 1);
    switch (c) { case 1: case 14: link(L, B); break; case 2: case 13: link(B, R); break; case 3: case 12: link(L, R); break; case 4: case 11: link(T, R); break;
      case 6: case 9: link(T, B); break; case 7: case 8: link(T, L); break; case 5: link(T, R); link(L, B); break; case 10: link(L, T); link(B, R); break; }
  }
  const seen = new Set(), loops = [];
  for (const st of nb.keys()) { if (seen.has(st)) continue; const lp = []; let prev = -1, cur = st;
    while (cur !== undefined && !seen.has(cur)) { seen.add(cur); lp.push([Math.floor(cur / 65536) - 4 >> 0, (cur % 65536) - 4]); const n = nb.get(cur); const nx = n[0] !== prev ? n[0] : n[1]; prev = cur; cur = nx; }
    if (lp.length > 3) loops.push(lp.map(([a, b]) => [a / 2, b / 2])); }
  const rdp = (P, eps) => { if (P.length < 3) return P; const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1; const S = [[0, P.length - 1]];
    while (S.length) { const [a, b] = S.pop(); const [ax, ay] = P[a], [bx, by] = P[b], dx = bx - ax, dy = by - ay, Ln = Math.hypot(dx, dy) || 1e-9; let mdv = 0, mi = -1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((P[i][0] - ax) * dy - (P[i][1] - ay) * dx) / Ln; if (d > mdv) { mdv = d; mi = i; } }
      if (mdv > eps && mi > 0) { keep[mi] = 1; S.push([a, mi], [mi, b]); } } return P.filter((_, i) => keep[i]); };
  const simp = lp => { let f = 0, fd = -1; for (let i = 1; i < lp.length; i++) { const d = (lp[i][0] - lp[0][0]) ** 2 + (lp[i][1] - lp[0][1]) ** 2; if (d > fd) { fd = d; f = i; } }
    const A = rdp(lp.slice(0, f + 1), o.eps || .55), B = rdp(lp.slice(f).concat([lp[0]]), o.eps || .55); return A.concat(B.slice(1, -1)); };
  const area = p => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  const inside = (p, q) => { let r = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const a = p[i], b = p[j]; if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r; } return r; };
  const LS = loops.map(simp).filter(p => p.length >= 3).map(p => ({ p, a: Math.abs(area(p)) })).filter(l => l.a > 2.5).sort((a, b) => b.a - a.a);
  const s = Hm / MH, toV = ([px, py]) => new THREE.Vector2((px - W / 2) * s, (Hh / 2 - py) * s);
  const shapes = [];
  LS.forEach((l, i) => { let par = null; for (let j = i - 1; j >= 0; j--) if (inside(LS[j].p, l.p[0])) { par = LS[j]; break; }
    l.depth = par ? par.depth + 1 : 0;
    if (l.depth % 2 === 0) { l.shape = new THREE.Shape(l.p.map(toV)); shapes.push(l.shape); } else if (par && par.shape) par.shape.holes.push(new THREE.Path(l.p.map(toV))); });
  if (!shapes.length) return null;
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: D, bevelEnabled: false, curveSegments: 1 });
  { const P = geo.attributes.position, U = geo.attributes.uv; for (let i = 0; i < P.count; i++) U.setXY(i, (P.getX(i) / s + W / 2) / W, (P.getY(i) / s + Hh / 2) / Hh); U.needsUpdate = true; }
  geo.computeVertexNormals();
  // 앞면 텍스처: 가장자리 번짐 방지로 색을 바깥쪽으로 팽창시켜 깔고 원본을 위에
  const k = 4, cc = document.createElement('canvas'); cc.width = W * k; cc.height = Hh * k; const cg = cc.getContext('2d', { willReadFrequently: true });
  for (let a = 0; a < 12; a++) drawAt(cg, k, Math.cos(a / 12 * 6.283) * 3 * k, Math.sin(a / 12 * 6.283) * 3 * k);
  drawAt(cg, k, 0, 0);
  cg.globalCompositeOperation = 'source-atop';
  if (o.tint) { cg.fillStyle = o.tint; cg.fillRect(0, 0, cc.width, cc.height); }
  if (o.recolorFrom != null) { cg.fillStyle = o.recolor || '#ffffff'; cg.fillRect(pad * k + MW * k * o.recolorFrom, 0, cc.width, cc.height); }
  cg.globalCompositeOperation = 'destination-over'; cg.fillStyle = '#808080'; cg.fillRect(0, 0, cc.width, cc.height); cg.globalCompositeOperation = 'source-over';
  let sr = 0, sg = 0, sb = 0, sn = 0; { const d = cg.getImageData(0, 0, cc.width, cc.height).data; for (let y = 0; y < Hh; y += 2) for (let x = 0; x < W; x += 2) if (M[y * W + x]) { const i = ((y * k + 2) * cc.width + x * k + 2) * 4; sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; sn++; } }
  const avg = sn ? new THREE.Color(sr / sn / 255, sg / sn / 255, sb / sn / 255) : new THREE.Color(.7, .7, .7);
  const lum = avg.r * .3 + avg.g * .59 + avg.b * .11;
  const tex = new THREE.CanvasTexture(cc); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const dayEI = o.dayEI ?? .08;
  const capM = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : dayEI, roughness: .42, metalness: .08 });
  capM.userData.dayEI = dayEI; (world.signMats = world.signMats || []).push(capM);
  const sideCol = o.side != null ? new THREE.Color(o.side) : lum > .82 ? new THREE.Color(0xb3b8bc) : avg.clone().convertSRGBToLinear().multiplyScalar(.55).convertLinearToSRGB();
  const sideM = new THREE.MeshStandardMaterial({ color: sideCol, roughness: .45, metalness: .45 });
  const m = new THREE.Mesh(geo, [capM, sideM]); m.castShadow = true; m.userData.w = MW * s; m.userData.h = Hm;
  return m;
}
// 벽(법선 nx,nz)에 로고를 붙인다. 뒷면이 벽, 바깥에서 바르게 읽힘.
function mountLogo(m, x, y, z, nx, nz, parent) { if (!m) return null; m.position.set(x, y, z); m.rotation.y = Math.atan2(nx, nz); (parent || scene).add(m); return m; }
// 히어로 모델 표면에 맞춰 붙이기: 바깥에서 벽 쪽으로 레이를 쏴 실제 면 위치·법선을 얻는다
function heroWallHit(root, x, y, z, dx, dz, maxD = 60) {
  const rc = new THREE.Raycaster(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, 0, dz).normalize(), 0, maxD); rc.firstHitOnly = true;
  const h = (Array.isArray(root) ? rc.intersectObjects(root, true) : rc.intersectObject(root, true)).find(q => q.face && q.object.visible); if (!h) return null;
  const n = h.face.normal.clone().transformDirection(h.object.matrixWorld); n.y = 0; if (n.lengthSq() < .1) return null; n.normalize();
  if (n.x * dx + n.z * dz > 0) n.negate(); return { x: h.point.x, y: h.point.y, z: h.point.z, nx: n.x, nz: n.z };
}
// ── 실측 창호 건물 키트: PLATEAU LOD2 외곽·높이(직접 디코딩) + 현장 사진에서 센 층수·창 피치로 벽(스팬드럴 띠)·움푹 들어간 유리·돌출 멀리언을 실제 위치에 생성.
//    사진을 벽에 붙이지 않는다. 건물의 글자는 사진에서 읽어 입체 글자로 만든다.
function fkPolyOrient(P) { let a = 0; for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length]; a += x1 * z2 - x2 * z1; } return a > 0 ? 1 : -1; }
function buildFacadeBldg(spec) {
  const grp = new THREE.Group(); grp.name = 'FK_' + spec.name; const night = [];
  const M = {}; const mat = (k, o) => M[k] || (M[k] = new THREE.MeshStandardMaterial(o));
  for (const v of spec.vols) {
    const P = v.poly, sgn = fkPolyOrient(P), sk = v.skin, rnd = (() => { let s = (v.seed || 7) * 9301; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const B = { wall: [], glass: [], glassL: [], mull: [], reveal: [] };
    const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
    // 층 경계
    const levels = []; { let y = v.y0; for (const f of v.floors) { levels.push([y, y + f.h, f]); y += f.h; } }
    for (let i = 0; i < P.length; i++) {
      const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length], L = Math.hypot(x2 - x1, z2 - z1); if (L < .05) continue;
      const tx = (x2 - x1) / L, tz = (z2 - z1) / L, nx = tz * sgn, nz = -tx * sgn; // 바깥 법선
      const at = (s, y, o) => [x1 + tx * s + nx * o, y, z1 + tz * s + nz * o];
      const skip = v.blank && v.blank.includes(i);
      for (const [ya, yb, f] of levels) {
        if (skip || f.kind === 'solid' || L < (sk.minLen || 1.2)) { quad(B.wall, at(0, ya, 0), at(L, ya, 0), at(L, yb, 0), at(0, yb, 0)); continue; }
        if (f.kind === 'punched' || (sk.punched && f.kind !== 'shop')) { // 개구부형(타일 벽에 뚫린 창): 창 폭·높이·창대 높이를 사진에서 센 값으로
          const ww = f.ww ?? sk.ww, wh = f.wh ?? sk.wh, sill = f.sill ?? sk.sill, pitch = f.pitch ?? sk.pitch, n = Math.max(1, Math.floor(L / pitch)), w = L / n, d = sk.recess ?? .25, y0w = ya + sill, y1w = Math.min(yb - .1, y0w + wh);
          quad(B.wall, at(0, ya, 0), at(L, ya, 0), at(L, y0w, 0), at(0, y0w, 0)); quad(B.wall, at(0, y1w, 0), at(L, y1w, 0), at(L, yb, 0), at(0, yb, 0));
          let sPrev = 0; for (let k = 0; k < n; k++) { const s0 = k * w + (w - ww) / 2, s1 = s0 + ww; quad(B.wall, at(sPrev, y0w, 0), at(s0, y0w, 0), at(s0, y1w, 0), at(sPrev, y1w, 0)); sPrev = s1;
            quad(rnd() < (sk.lit ?? .4) ? B.glassL : B.glass, at(s0, y0w, -d), at(s1, y0w, -d), at(s1, y1w, -d), at(s0, y1w, -d));
            quad(B.reveal, at(s0, y0w, 0), at(s1, y0w, 0), at(s1, y0w, -d), at(s0, y0w, -d)); quad(B.reveal, at(s0, y1w, -d), at(s1, y1w, -d), at(s1, y1w, 0), at(s0, y1w, 0));
            quad(B.reveal, at(s0, y0w, -d), at(s0, y1w, -d), at(s0, y1w, 0), at(s0, y0w, 0)); quad(B.reveal, at(s1, y0w, 0), at(s1, y1w, 0), at(s1, y1w, -d), at(s1, y0w, -d)); }
          quad(B.wall, at(sPrev, y0w, 0), at(L, y0w, 0), at(L, y1w, 0), at(sPrev, y1w, 0)); continue; }
        const sp = f.spand ?? sk.spand, gTop = yb - (f.head ?? 0), gBot = ya + sp, d = sk.recess ?? .22;
        quad(B.wall, at(0, ya, 0), at(L, ya, 0), at(L, gBot, 0), at(0, gBot, 0));            // 스팬드럴(허리벽) 띠
        if (gTop < yb) quad(B.wall, at(0, gTop, 0), at(L, gTop, 0), at(L, yb, 0), at(0, yb, 0));
        const pitch = f.pitch ?? sk.pitch, n = Math.max(1, Math.round(L / pitch)), w = L / n;
        for (let k = 0; k < n; k++) { const s0 = k * w, s1 = s0 + w; const lit = f.kind === 'shop' ? true : rnd() < (sk.lit ?? .45);
          quad(lit ? B.glassL : B.glass, at(s0, gBot, -d), at(s1, gBot, -d), at(s1, gTop, -d), at(s0, gTop, -d)); }
        quad(B.reveal, at(0, gBot, 0), at(L, gBot, 0), at(L, gBot, -d), at(0, gBot, -d));      // 창턱
        quad(B.reveal, at(0, gTop, -d), at(L, gTop, -d), at(L, gTop, 0), at(0, gTop, 0));      // 창 윗면
        // 멀리언(세로 창살): 피치마다 돌출 박스
        const mw = (f.mullW ?? sk.mullW ?? 0) / 2, md = f.mullD ?? sk.mullD ?? 0; // 멀리언 치수가 없는 스킨은 멀리언 없음(예전엔 NaN 좌표 → 콘솔 오류)
        for (const th of (f.transom ?? sk.transom ?? [])) { const yy = ya + th; quad(B.mull, at(0, yy - .06, md), at(L, yy - .06, md), at(L, yy + .06, md), at(0, yy + .06, md)); quad(B.mull, at(0, yy + .06, md), at(L, yy + .06, md), at(L, yy + .06, -d), at(0, yy + .06, -d)); }
        if (sk.hbar) for (const yy of [gBot, gTop]) { quad(B.mull, at(0, yy - .07, md), at(L, yy - .07, md), at(L, yy + .07, md), at(0, yy + .07, md)); }
        if (mw > 0) for (let k = 0; k <= n; k++) { const s = k * w; const s0 = Math.max(0, s - mw), s1 = Math.min(L, s + mw);
          quad(B.mull, at(s0, gBot, md), at(s1, gBot, md), at(s1, gTop, md), at(s0, gTop, md));
          quad(B.mull, at(s0, gBot, -d), at(s0, gBot, md), at(s0, gTop, md), at(s0, gTop, -d)); quad(B.mull, at(s1, gBot, md), at(s1, gBot, -d), at(s1, gTop, -d), at(s1, gTop, md)); }
        if (sk.sub) for (let k = 0; k < n; k++) for (let j = 1; j <= sk.sub; j++) { const s = k * w + w * j / (sk.sub + 1), hw = .035, dd = Math.min(md, .08); // 칸 안의 가는 세로 창살
          quad(B.mull, at(s - hw, gBot, dd), at(s + hw, gBot, dd), at(s + hw, gTop, dd), at(s - hw, gTop, dd)); }
      }
    }
    const mk = (arr, m) => { if (!arr.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; grp.add(o); return o; };
    mk(B.wall, mat('w' + sk.wall, { color: sk.wall, roughness: .7, metalness: sk.wallMetal ?? .15, side: THREE.DoubleSide }));
    mk(B.reveal, mat('r' + sk.wall, { color: new THREE.Color(sk.wall).multiplyScalar(.8), roughness: .7, side: THREE.DoubleSide }));
    mk(B.mull, mat('m' + sk.mull, { color: sk.mull, roughness: .4, metalness: .6, side: THREE.DoubleSide }));
    const g0 = mat('g' + sk.glass, { color: sk.glass, roughness: .08, metalness: .65, envMapIntensity: 1.2, side: THREE.DoubleSide });
    const gl = mat('gl' + sk.glass, { color: sk.glass, roughness: .08, metalness: .55, emissive: new THREE.Color(sk.glow || 0xffe2b0), emissiveIntensity: 0, side: THREE.DoubleSide }); if (!night.includes(gl)) night.push(gl);
    mk(B.glass, g0); mk(B.glassL, gl);
    // 지붕 + 파라펫
    { const sh = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))); const rg = new THREE.ShapeGeometry(sh); rg.rotateX(-Math.PI / 2); rg.translate(0, v.y1, 0);
      const r = new THREE.Mesh(rg, mat('roof', { color: 0x8d9195, roughness: .9, side: THREE.DoubleSide })); r.receiveShadow = true; grp.add(r);
      const pa = []; for (let i = 0; i < P.length; i++) { const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % P.length]; pa.push(x1, v.y1, z1, x2, v.y1, z2, x2, v.y1 + (v.parapet ?? 1), z2, x1, v.y1, z1, x2, v.y1 + (v.parapet ?? 1), z2, x1, v.y1 + (v.parapet ?? 1), z1); }
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pa, 3)); pg.computeVertexNormals(); grp.add(new THREE.Mesh(pg, mat('w' + (v.parapetCol || sk.wall), { color: v.parapetCol || sk.wall, roughness: .7, side: THREE.DoubleSide }))); }
    // 충돌
    if (v.y0 < 1) { const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
  }
  grp.position.y = groundY; scene.add(grp); world.heroNight = (world.heroNight || []).concat(night);
  // 글자: 사진에서 읽은 문구를 입체로 (직선 면 / 곡면은 한 글자씩)
  // 글자 경로: 바깥에서 볼 때 왼쪽→오른쪽 순서의 열린 폴리라인. 바깥 법선 = (-tz, tx)
  const edgeAt = (P, s) => { let acc = 0; for (let i = 0; i < P.length - 1; i++) { const [x1, z1] = P[i], [x2, z2] = P[i + 1], L = Math.hypot(x2 - x1, z2 - z1); if (s <= acc + L || i === P.length - 2) { const t = Math.min(1, Math.max(0, (s - acc) / (L || 1))), tx = (x2 - x1) / (L || 1), tz = (z2 - z1) / (L || 1); return { x: x1 + (x2 - x1) * t, z: z1 + (z2 - z1) * t, nx: -tz, nz: tx }; } acc += L; } };
  for (const sg of (spec.signs || [])) { try {
    const P = sg.path; const txt = (ch, font, col, h) => { const c = document.createElement('canvas'), g = c.getContext('2d'); g.font = font; const w = Math.ceil(g.measureText(ch).width) + 24; c.width = w; c.height = Math.ceil(parseInt(font.match(/(\d+)px/)[1]) * 1.25); g.font = font; g.fillStyle = col; g.textBaseline = 'middle'; g.fillText(ch, 12, c.height / 2); return c; };
    if (sg.board) { const p = edgeAt(P, sg.s), b = new THREE.Mesh(new THREE.BoxGeometry(sg.board[0], sg.board[1], .2), mat('bd' + sg.boardCol, { color: sg.boardCol || 0xffffff, roughness: .5, emissive: sg.boardCol || 0xffffff, emissiveIntensity: 0 })); b.position.set(p.x + p.nx * (.1 + (sg.o || 0)), groundY + sg.y, p.z + p.nz * (.1 + (sg.o || 0))); b.rotation.y = Math.atan2(p.nx, p.nz); scene.add(b); }
    if (sg.img) { const m = logo3D(sg.img, { h: sg.h, depth: sg.d || .2, tint: sg.tint, dayEI: sg.dayEI ?? .1 }); const p = edgeAt(P, sg.s); if (m) mountLogo(m, p.x + p.nx * ((sg.o || 0) + .22), groundY + sg.y, p.z + p.nz * ((sg.o || 0) + .22), p.nx, p.nz); continue; }
    if (sg.perChar) { let s = sg.s; for (const ch of [...sg.text]) { if (ch === ' ') { s += sg.h * .5; continue; } const c = txt(ch, sg.font, sg.color, sg.h); const m = logo3D(c, { h: sg.h * 1.25, depth: sg.d || .2, res: 90, dayEI: sg.dayEI ?? .12, side: sg.sideCol }); const p = edgeAt(P, s + (m ? m.userData.w / 2 : 0)); if (m) mountLogo(m, p.x + p.nx * ((sg.o || 0) + .22), groundY + sg.y, p.z + p.nz * ((sg.o || 0) + .22), p.nx, p.nz); if (m && sg.charBoard) { const bw = m.userData.w * (sg.track || .92) + .02, b = new THREE.Mesh(new THREE.BoxGeometry(bw, sg.h * 1.45, .14), mat('cb' + sg.charBoard, { color: sg.charBoard, roughness: .5, emissive: sg.charBoard, emissiveIntensity: .05 })); b.position.set(p.x + p.nx * ((sg.o || 0) + .1), groundY + sg.y, p.z + p.nz * ((sg.o || 0) + .1)); b.rotation.y = Math.atan2(p.nx, p.nz); scene.add(b); } s += (m ? m.userData.w : sg.h) * (sg.track || .92); } }
    else { const c = txt(sg.text, sg.font, sg.color, sg.h); const m = logo3D(c, { h: sg.h * 1.25, depth: sg.d || .2, res: 110, dayEI: sg.dayEI ?? .12, side: sg.sideCol }); const p = edgeAt(P, sg.s); if (m) mountLogo(m, p.x + p.nx * ((sg.o || 0) + .22), groundY + sg.y, p.z + p.nz * ((sg.o || 0) + .22), p.nx, p.nz); }
  } catch (e) { console.warn('fk sign', e); } }
  return grp;
}
// 福岡朝日ビル (PLATEAU LOD2 bldg_64c28f1e): 저층부 외곽(OSM) 0→33.3m(1층 5.3m + 8개 층 3.5m), 상부 탑(LOD2 52.3m 지붕 외곽, 정면에서 약 6m 후퇴) 33.3→50.8m(5개 층 3.5m)
//  사진(Commons 'Fukuoka Center Bldg and Fukuoka Asahi Bldg … 20250624 172636'): 청동색 가로 띠 + 약 1.5m 피치 세로 창살, 저층부 어두운 유리 / 탑 밝은 유리
//  글자(사진 판독): Comfort Hotel Hakata · asahi.com · 朝日カルチャーセンター · 朝日新聞 · コンフォートホテル博多 · 韓国観光公社 · 日刊スポーツ · 福岡朝日ビル
function buildAsahiBldg() {
  const podium = [[-1093.3, -104.1], [-1093.4, -107.7], [-1092.4, -127.0], [-1119.4, -128.2], [-1120.1, -101.5], [-1119.2, -97.1], [-1117.7, -92.7], [-1114.8, -86.7], [-1110.4, -80.8], [-1102.3, -73.0], [-1065.0, -39.7], [-1047.1, -59.7], [-1088.9, -97.1], [-1090.8, -98.8], [-1092.0, -100.7]];
  const tower = [[-1097.1, -97.8], [-1095.1, -95.1], [-1084.3, -84.9], [-1075.7, -77.7], [-1050.9, -55.5], [-1061.1, -44.0], [-1098.0, -76.8], [-1103.4, -82.0], [-1105.6, -84.1], [-1107.8, -86.9], [-1109.6, -89.4], [-1111.1, -92.0], [-1112.6, -95.9], [-1113.8, -99.5], [-1114.3, -102.3], [-1114.4, -105.6], [-1113.6, -128.0], [-1098.3, -127.3], [-1099.3, -106.1], [-1099.2, -103.9], [-1098.4, -101.0]];
  const BR = 0x6a5444, F = (n, h, o = {}) => Array.from({ length: n }, () => Object.assign({ h }, o));
  buildFacadeBldg({ name: 'asahi', vols: [
    { poly: podium, y0: 0, y1: 33.3, seed: 3, floors: [{ h: 5.3, kind: 'shop', spand: .5, head: 1.1, pitch: 3.0, mullW: .22 }, ...F(8, 3.5)],
      skin: { wall: 0x77604f, mull: 0x856b58, glass: 0x6e7b7e, glow: 0xfff0d8, pitch: 1.5, spand: .95, mullW: .16, mullD: .12, recess: .22, lit: .55 } },
    { poly: tower, y0: 33.3, y1: 50.8, seed: 5, parapet: 1.6, floors: F(5, 3.5),
      skin: { wall: BR, mull: 0x7a6250, glass: 0xc3ccd0, glow: 0xfff3e0, pitch: 1.5, spand: .95, mullW: .16, mullD: .12, recess: .2, lit: .35 } }],
    signs: (() => {
      const TP = [[-1113.6, -128.0], [-1114.4, -105.6], [-1114.3, -102.3], [-1113.8, -99.5], [-1112.6, -95.9], [-1111.1, -92.0], [-1109.6, -89.4], [-1107.8, -86.9], [-1105.6, -84.1], [-1103.4, -82.0], [-1098.0, -76.8], [-1061.1, -44.0]];
      const PP = [[-1119.4, -128.2], [-1120.1, -101.5], [-1119.2, -97.1], [-1117.7, -92.7], [-1114.8, -86.7], [-1110.4, -80.8], [-1102.3, -73.0], [-1065.0, -39.7]];
      const SANS = '"Helvetica Neue",Arial,sans-serif', JP = '"Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
      const asahiCom = (() => { const c = document.createElement('canvas'); c.width = 900; c.height = 260; const g = c.getContext('2d'); g.fillStyle = '#d7192b'; g.beginPath(); g.ellipse(450, 130, 430, 110, -.05, 0, 7); g.fill(); g.fillStyle = '#ffffff'; g.font = `700 150px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('asahi.com', 450, 136); return c; })();
      return [
        { path: TP, s: 60.5, y: 50.7, h: 2.3, text: 'Comfort Hotel Hakata', font: `600 200px ${SANS}`, color: '#ffffff', d: .3, dayEI: .25 },
        { path: TP, s: 98.5, y: 50.3, h: 1.9, img: asahiCom, d: .3, dayEI: .2 },
        { path: TP, s: 23.5, y: 50.6, h: 1.9, text: '朝日カルチャーセンター', perChar: true, font: `900 200px ${JP}`, color: '#ffffff', track: .95, dayEI: .25 },
        { path: TP, s: 9.5, y: 49.7, h: 1.7, text: '朝', perChar: true, font: `900 200px ${JP}`, color: '#ffffff' },
        { path: TP, s: 12.0, y: 49.9, h: 1.7, text: '日', perChar: true, font: `900 200px ${JP}`, color: '#ffffff', charBoard: 0xd4246c },
        { path: TP, s: 14.6, y: 50.1, h: 1.7, text: '新聞', perChar: true, font: `900 200px ${JP}`, color: '#ffffff' },
        { path: PP, s: 40.6, y: 31.6, h: 1.55, text: 'コンフォートホテル博多', perChar: true, font: `700 200px ${JP}`, color: '#1a1a1a', charBoard: 0xf4f4f2, track: .96, sideCol: 0x333333 },
        { path: PP, s: 21.0, y: 30.6, h: 1.25, text: '韓国観光公社', perChar: true, font: `700 200px ${JP}`, color: '#1a1a1a', charBoard: 0xf4f4f2, sideCol: 0x333333 },
        { path: PP, s: 4.0, y: 27.8, h: 1.15, text: '日刊スポーツ', perChar: true, font: `800 200px ${JP}`, color: '#1d3d9a', charBoard: 0xf4f4f2, sideCol: 0x223366 },
        { path: PP, s: 64.0, y: 4.9, h: .8, text: '福岡朝日ビル', font: `700 200px ${JP}`, color: '#ffffff', d: .1, dayEI: .3 },
        { path: PP, s: 75.0, y: 4.9, h: .75, text: 'Comfort Hotel Hakata', font: `600 200px ${SANS}`, color: '#ffffff', d: .1, dayEI: .3 }];
    })() });
  // コンフォートホテル 파란 사각 로고(오렌지 C) — 사진: 「コンフォートホテル博多」 앞
  try { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.fillStyle = '#123f8c'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#f29a1d'; g.lineWidth = 34; g.beginPath(); g.arc(128, 112, 62, .9, 2 * Math.PI - .9); g.stroke(); g.fillStyle = '#ffffff'; g.font = '700 38px "Helvetica Neue",Arial'; g.textAlign = 'center'; g.fillText('Comfort', 128, 222);
    const m = logo3D(c, { h: 2.0, depth: .25, dayEI: .2 }); if (m) mountLogo(m, -1116.3 - .9 * .3, groundY + 31.6, -89.8 + .435 * .3, -.9, .435); } catch (e) { console.warn('comfort logo', e); }
}
// 博多口 광장 앞 건물들 — PLATEAU LOD2(직접 디코딩) 외곽·높이 + Commons 사진에서 센 층수·창 피치·글자
//  福岡センタービル bldg_7515afd3: 'Fukuoka Center Bldg and Fukuoka Asahi Bldg the view from JR Hakata City'(2025) — 분홍빛 알루미늄 패널, 층마다 가로 유리띠, 1.6m 피치, 최상부 2개 층 무창(Rakuten 간판), 위에서 4번째 층 기계층(어두운 유리)
//  博多新三井ビル bldg_f8ecbf5e: 'Hakata Shin-mitsui Bldg the façade'(2024) — 흰 격자 커튼월 2.2m 피치, 층마다 회색 스팬드럴·주유리·상부 소창(가로 창살), 1층 열주, 三井住友銀行
//  ホテルルートイン博多駅前 bldg_d46fc4ff: 'Hotel Route Inn Hakata Ekimae'(Commons) — 갈색 타일 + 작은 개구부 창, 옥상 녹색 유리 간판 「ホテル ルートイン」·R 로고
//  博多バスターミナル bldg_7b532f7a: 'Hakata Bus Terminal the view ENE from the intersection'(2023)·'Hakata Bus Terminal 20180905' — 크림색 무창 벽, 둥근 모서리 세로 슬릿 창, 남면 층별 입점 간판탑·파란 세로띠, 서면 타공 금속 패널·캐노피 「博多バスターミナル」
function buildHakataPlazaBldgs() {
  const F = (n, h, o = {}) => Array.from({ length: n }, () => Object.assign({ h }, o));
  const SANS = '"Helvetica Neue",Arial,sans-serif', JP = '"Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",sans-serif';
  const cv = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; };
  // 福岡センタービル
  try { const CT = [[-1109.5, -188.0], [-1102.5, -187.7], [-1088.8, -186.9], [-1091.6, -138.8], [-1118.1, -140.1], [-1116.0, -182.9], [-1115.8, -183.8], [-1115.7, -184.6], [-1115.0, -185.4], [-1114.2, -186.2], [-1112.7, -187.4], [-1111.4, -187.8], [-1110.2, -188.0]];
    const fl = [{ h: 5.5, kind: 'shop', spand: .5, head: 1.0, pitch: 3.2, mullW: .25 }, ...F(7, 3.7), { h: 3.7, spand: .6, head: .3 }, ...F(3, 3.7), { h: 5.1, kind: 'solid' }];
    const rak = cv(900, 230, (g, w, h) => { g.fillStyle = '#bf0000'; g.font = `italic 800 170px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('Rakuten', w / 2, h / 2 - 6); g.fillRect(w * .2, h * .84, w * .6, 12); });
    buildFacadeBldg({ name: 'center', vols: [{ poly: CT, y0: 0, y1: 51.3, seed: 11, parapet: .8, floors: fl, skin: { wall: 0xb39789, mull: 0xc7ab9d, glass: 0xa3b3ba, glow: 0xfff1dc, pitch: 1.6, spand: 1.75, head: .15, mullW: .14, mullD: .1, recess: .18, lit: .5 } }],
      signs: [{ path: [[-1115.8, -183.8], [-1118.1, -140.1]], s: 5.6, y: 48.9, h: 1.6, img: rak, d: .2, dayEI: .15, board: [8.6, 2.2], boardCol: 0xf6f6f4 }] }); } catch (e) { console.warn('center', e); }
  // 博多新三井ビル
  try { const SM = [[-1094.8, 27.3], [-1082.5, 14.8], [-1127.9, -25.6], [-1139.3, -13.7], [-1128.3, -3.5], [-1105.9, 17.1]], PH = [[-1105.9, 17.3], [-1100.7, 11.8], [-1123.6, -8.9], [-1128.5, -3.5]];
    buildFacadeBldg({ name: 'shinmitsui', vols: [
      { poly: SM, y0: 0, y1: 45.9, seed: 13, parapet: .6, floors: [{ h: 6.3, kind: 'shop', spand: .4, head: 1.4, pitch: 4.4, mullW: .5 }, ...F(11, 3.6)],
        skin: { wall: 0x8f989d, mull: 0xeef1f2, glass: 0x7f8e96, glow: 0xfff3e0, pitch: 2.2, spand: 1.33, head: 0, transom: [2.75], hbar: true, mullW: .12, mullD: .1, recess: .12, lit: .45 } },
      { poly: PH, y0: 45.9, y1: 51.0, floors: [{ h: 5.1, kind: 'solid' }], skin: { wall: 0xb9bdbf, mull: 0xffffff, glass: 0x888888, pitch: 3, spand: 1, mullW: .1, mullD: .1 } }],
      signs: [{ path: [[-1082.5, 14.8], [-1127.9, -25.6]], s: 50.5, y: 5.2, h: .85, text: '三井住友銀行', font: `700 200px ${JP}`, color: '#0b5e3a', d: .1, board: [6.4, 1.3], boardCol: 0xf4f4f2, dayEI: .2 }] }); } catch (e) { console.warn('shinmitsui', e); }
  // ホテルルートイン博多駅前
  try { const RI = [[-1160.7, 7.4], [-1158.9, 9.0], [-1150.9, 16.4], [-1148.6, 18.5], [-1147.5, 19.5], [-1138.2, 28.0], [-1131.4, 20.0], [-1133.1, 18.5], [-1136.5, 15.6], [-1134.8, 13.6], [-1139.1, 9.8], [-1143.8, 15.3], [-1147.2, 12.2], [-1142.5, 6.8], [-1150.7, -0.3], [-1154.8, 4.4], [-1156.6, 2.8]];
    const g = buildFacadeBldg({ name: 'routeinn', vols: [{ poly: RI, y0: 0, y1: 45.1, seed: 17, parapet: .6, floors: [{ h: 4.6, kind: 'shop', spand: .4, head: .9, pitch: 3.0, mullW: .2 }, ...F(13, 3.12)],
      skin: { wall: 0x6f5c51, mull: 0x5a4a40, glass: 0x56636a, glow: 0xffe6c0, punched: true, ww: 1.05, wh: 1.4, sill: .9, pitch: 2.5, recess: .28, lit: .5, mullW: .1, mullD: .05, spand: 1 } }] });
    // 옥상 녹색 유리 간판 상자 + 글자
    const gm = new THREE.MeshStandardMaterial({ color: 0x4f9c82, roughness: .15, metalness: .4, transparent: true, opacity: .9, emissive: 0x2f7a62, emissiveIntensity: .05 }); (world.signMats = world.signMats || []).push(gm); gm.userData.dayEI = .05;
    const a = [-1158.9, 9.0], b = [-1138.2, 28.0], L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = -tz, nz = tx;
    const box = new THREE.Mesh(new THREE.BoxGeometry(L, 4.4, 2.6), gm); box.position.set((a[0] + b[0]) / 2 - nx * 1.4, groundY + 45.1 + 2.2, (a[1] + b[1]) / 2 - nz * 1.4); box.rotation.y = Math.atan2(nx, nz); scene.add(box);
    const t = logo3D(cv(1400, 240, (q, w, h) => { q.fillStyle = '#ffffff'; q.font = `800 190px ${JP}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText('ホテル ルートイン', w / 2, h / 2); }), { h: 2.6, depth: .22, dayEI: .3 });
    if (t) mountLogo(t, (a[0] + b[0]) / 2 - nx * .05, groundY + 47.3, (a[1] + b[1]) / 2 - nz * .05, nx, nz);
    const e0 = [-1150.7, -0.3], e1 = [-1154.8, 4.4], el = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]), ex = (e1[0] - e0[0]) / el, ez = (e1[1] - e0[1]) / el; // 역 방향 짧은 면: R 로고
    const R = logo3D(cv(300, 300, (q) => { q.fillStyle = '#2e8b6e'; q.beginPath(); q.arc(150, 150, 140, 0, 7); q.fill(); q.strokeStyle = '#fff'; q.lineWidth = 16; q.beginPath(); q.arc(150, 150, 112, 0, 7); q.stroke(); q.fillStyle = '#fff'; q.font = `italic 900 190px ${SANS}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText('R', 150, 160); }), { h: 3.4, depth: .3, dayEI: .3 });
    if (R) mountLogo(R, (e0[0] + e1[0]) / 2 - ez * .3, groundY + 47.2, (e0[1] + e1[1]) / 2 + ex * .3, -ez, ex);
  } catch (e) { console.warn('routeinn', e); }
  // 博多バスターミナル
  try { const BT = [[-1188.9, -32.8], [-1186.6, -30.7], [-1184.2, -27.2], [-1184.0, -26.6], [-1183.3, -24.7], [-1184.0, -20.6], [-1185.3, -18.2], [-1221.7, 18.5], [-1246.5, 43.4], [-1249.6, 44.8], [-1253.5, 45.6], [-1258.7, 45.9], [-1261.7, 45.0], [-1265.5, 42.0], [-1267.1, 37.8], [-1268.5, 31.3], [-1269.0, 25.3], [-1269.2, 21.7], [-1268.3, 18.5], [-1260.7, -10.2], [-1254.6, -4.7], [-1247.3, -11.8], [-1253.7, -18.5], [-1249.6, -23.1], [-1255.6, -29.1], [-1254.4, -33.4], [-1251.8, -36.4], [-1190.2, -33.6]];
    const fl = [{ h: 8.0, kind: 'shop', spand: .6, head: 1.2, pitch: 4.0, mullW: .3 }, { h: 3.4, kind: 'solid' }, ...F(5, 4.6, { kind: 'solid' }), ...F(2, 5.6, { kind: 'punched' })];
    buildFacadeBldg({ name: 'busterminal', vols: [{ poly: BT, y0: 0, y1: 45.6, seed: 19, parapet: 1.2, floors: fl,
      skin: { wall: 0xe7e1d5, mull: 0xd8d2c6, glass: 0x3f4b55, glow: 0xffefd6, ww: .55, wh: 4.4, sill: .6, pitch: 2.4, recess: .3, lit: .4, pitch2: 2.4, spand: 1, mullW: .2, mullD: .1 } }],
      signs: [{ path: [[-1190.2, -33.6], [-1251.8, -36.4]], s: 3.5, y: 42.8, h: 2.1, text: '博多バスターミナル', perChar: true, font: `800 200px ${JP}`, color: '#1f5bb5', track: .98, sideCol: 0x1a3d77, dayEI: .2 },
        { path: [[-1246.5, 43.4], [-1221.7, 18.5], [-1185.3, -18.2]], s: 52, y: 9.6, h: 1.35, text: '博多バスターミナル', font: `800 200px ${JP}`, color: '#1f5bb5', d: .15, dayEI: .25 }] });
    // 서면 캐노피 띠 + 원기둥 열주
    const cm = new THREE.MeshStandardMaterial({ color: 0xece7dc, roughness: .55 }), colM = new THREE.MeshStandardMaterial({ color: 0xe9e4d9, roughness: .6 });
    for (const [a, b] of [[[-1246.5, 43.4], [-1221.7, 18.5]], [[-1221.7, 18.5], [-1185.3, -18.2]]]) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), tx = (b[0] - a[0]) / L, tz = (b[1] - a[1]) / L, nx = -tz, nz = tx;
      const band = new THREE.Mesh(new THREE.BoxGeometry(L, 3.0, 2.8), cm); band.position.set((a[0] + b[0]) / 2 + nx * 1.3, groundY + 9.6, (a[1] + b[1]) / 2 + nz * 1.3); band.rotation.y = Math.atan2(nx, nz); band.castShadow = true; scene.add(band);
      for (let s = 3; s < L; s += 7.5) { const c = new THREE.Mesh(new THREE.CylinderGeometry(.42, .42, 8.1, 16), colM); const px = a[0] + tx * s + nx * 2.4, pz = a[1] + tz * s + nz * 2.4; c.position.set(px, groundY + 4.05, pz); scene.add(c); addCollider(px, pz, .6); }
      // 타공 금속 패널(12~41m): 점 타공 무늬 — 사진 bt3의 회색 대형 패널
      const pt = new THREE.CanvasTexture(cv(256, 256, (q, w, h) => { q.fillStyle = '#b9bcbd'; q.fillRect(0, 0, w, h); q.fillStyle = '#8e9294'; for (let y = 4; y < h; y += 8) for (let x = (y % 16 ? 4 : 0); x < w; x += 8) { q.beginPath(); q.arc(x, y, 2.2, 0, 7); q.fill(); } q.fillStyle = 'rgba(255,255,255,.35)'; for (let x = 0; x < w; x += 64) q.fillRect(x, 0, 3, h); }));
      pt.colorSpace = THREE.SRGBColorSpace; pt.wrapS = pt.wrapT = THREE.RepeatWrapping; pt.repeat.set(L / 8, 29 / 8);
      const mp = new THREE.Mesh(new THREE.PlaneGeometry(L - 6, 29), new THREE.MeshStandardMaterial({ map: pt, roughness: .5, metalness: .55 })); mp.position.set((a[0] + b[0]) / 2 + nx * .5, groundY + 26.5, (a[1] + b[1]) / 2 + nz * .5); mp.rotation.y = Math.atan2(nx, nz); scene.add(mp); }
    // 남면: 층별 입점 간판탑(조명 박스) + 파란 세로띠
    const S0 = [-1190.2, -33.6], S1 = [-1251.8, -36.4], SL = Math.hypot(S1[0] - S0[0], S1[1] - S0[1]), stx = (S1[0] - S0[0]) / SL, stz = (S1[1] - S0[1]) / SL, snx = -stz, snz = stx;
    const col = cv(360, 1600, (q, w, h) => { const rows = [['博多バスターミナル', '#ffffff', '#1d4fa3', 70], ['namco', '#e60012', '#ffffff', 0], ['紀伊國屋書店', '#ffffff', '#0f3f8f', 0], ['デコホーム', '#1e63b5', '#ffffff', 0], ['DAISO', '#e4007f', '#ffffff', 0], ['しまむら', '#e9546b', '#ffffff', 0], ['ASICS', '#ffffff', '#002f87', 0], ['Avail', '#e60012', '#ffffff', 0]];
      q.fillStyle = '#f2f2ef'; q.fillRect(0, 0, w, h); let y = 0; const rh = (h - 120) / 7;
      rows.forEach(([t, bg, fg, hh], i) => { const H = hh || rh; q.fillStyle = bg; q.fillRect(36, y + 8, w - 44, H - 16); q.fillStyle = fg; q.font = `800 ${i ? 74 : 40}px ${i === 1 || i === 4 || i === 6 || i === 7 ? SANS : JP}`; q.textAlign = 'center'; q.textBaseline = 'middle'; q.fillText(t, w / 2 + 14, y + H / 2, w - 70); y += H; });
      q.fillStyle = '#1d4fa3'; q.font = `700 40px ${SANS}`; q.textAlign = 'left'; ['7F', '6F', '5F', '4F'].forEach((f, i) => q.fillText(f, 2, 120 + rh * (i * 1.6 + .5))); });
    const ct = new THREE.CanvasTexture(col); ct.colorSpace = THREE.SRGBColorSpace; ct.anisotropy = 8; const ctm = new THREE.MeshStandardMaterial({ map: ct, emissiveMap: ct, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : .2, roughness: .45 }); ctm.userData.dayEI = .2; (world.signMats = world.signMats || []).push(ctm);
    const dk = new THREE.MeshStandardMaterial({ color: 0xdedbd2, roughness: .5 });
    const tower = new THREE.Mesh(new THREE.BoxGeometry(4.6, 20.5, .8), [dk, dk, dk, dk, ctm, dk]); tower.position.set(S0[0] + stx * 9 + snx * .45, groundY + 23.5, S0[1] + stz * 9 + snz * .45); tower.rotation.y = Math.atan2(snx, snz); scene.add(tower);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.3, 37, .5), new THREE.MeshStandardMaterial({ color: 0x1f6fc6, roughness: .4, metalness: .2 })); stripe.position.set(S0[0] + stx * 13.5 + snx * .3, groundY + 26.5, S0[1] + stz * 13.5 + snz * .3); stripe.rotation.y = Math.atan2(snx, snz); scene.add(stripe);
  } catch (e) { console.warn('busterminal', e); }
}
function heroImg(u) { return new Promise(r => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => r(im); im.onerror = () => r(null); im.src = u; }); }
function buildCanalCity() {
  new GLTFLoader().load('models/canalcity.glb?v=2', async g => {
    const root = g.scene; root.position.y = groundY; const night = [], signs = {};
    root.traverse(o => {
      if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true;
      const mt = o.material; if (mt.map) mt.map.anisotropy = 8;
      if (mt.emissiveMap) { mt.emissive = new THREE.Color(1, 1, 1); mt.emissiveIntensity = 0; night.push(mt); } // GLB 창문 야간 마스크
      if (mt.name === 'water') { mt.roughness = .12; mt.metalness = .2; mt.envMapIntensity = 1.4; }
      if (mt.name.startsWith('sign_')) signs[mt.name] = o;
      if (!/^(sign_|water|leaf|hedge)/.test(mt.name)) { try { o.geometry.computeBoundsTree(); } catch (e) {} colliders.push(o); }
    });
    scene.add(root); world.canal = root; world.canalNight = night; applyEnv();
    { // 선플라자 앞 운하 분수(정시 분수쇼): 노즐 열을 따라 물기둥이 춤춘다
      const jetGeo = new THREE.CylinderGeometry(.06, .2, 1, 8, 1, true).translate(0, .5, 0);
      const jetMat = new THREE.MeshBasicMaterial({ color: 0xeef8ff, transparent: true, opacity: .5, depthWrite: false });
      const N = 13, jets = new THREE.InstancedMesh(jetGeo, jetMat, N), pos = [];
      for (let i = 0; i < N; i++) pos.push([-408.2 - Math.sin(i / (N - 1) * Math.PI) * 1.6, -172 - i * 3.4]);
      root.add(jets); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p3 = new THREE.Vector3();
      world.canalFx = t => { const show = (t % 180) < 70; for (let i = 0; i < N; i++) { const h = show ? 1.5 + 7.5 * Math.abs(Math.sin(t * 1.4 + i * .55)) : .35 + .15 * Math.sin(t * 3 + i); p3.set(pos[i][0], -.9, pos[i][1]); sc.set(1 + h * .04, h, 1 + h * .04); m4.compose(p3, q, sc); jets.setMatrixAt(i, m4); } jets.instanceMatrix.needsUpdate = true; jetMat.opacity = cur.night ? .75 : .5; };
    }
    // 실제 로고: 캐널시티(Commons 공식 로고), OPA(Commons 공식 로고), 옥상 광고판(코카콜라 공식 로고 + 무지개 웨이브 띠)
    for (let i = 0; i < 40 && !(world.logoImgs && world.logoImgs.deptImg); i++) await new Promise(r => setTimeout(r, 500));
    const canalIm = world.logoImgs?.deptImg?.canal || await heroImg('https://upload.wikimedia.org/wikipedia/commons/5/5e/Canal_City_Hakata_logo.png');
    const opaIm = await heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/6/6b/OPA_Logo.svg/960px-OPA_Logo.svg.png');
    const cokeIm = await heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/c/ce/Coca-Cola_logo.svg/1280px-Coca-Cola_logo.svg.png');
    const xebIm = await heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/1/14/THE_SUPER_SPORTS_XEBIO_Logo.jpg/960px-THE_SUPER_SPORTS_XEBIO_Logo.jpg');
    // ── 나카강 쪽 정면 디테일 (사용자 사진 4장 + Commons 'Canal City Hakata 2011'): 원통 타워 = 아래 벽화 원통 → 파란 접시형 캐노피(하늘색 방사형 트러스)
    //    → 주황 플레어 링 6단 → 회색 리브 원통, 접시 앞 「CANAL CITY」 입체 로고(태양·초승달·물결), OPA 입체 흰 글자, 옥상 코카콜라 적색 광고판, 강변 meiji 광고탑·석등
    try {
      const C = new THREE.Vector3(-357.8, 0, -283), hide = n => { const o = root.getObjectByName(n); if (o) o.visible = false; };
      ['drum_canopy', 'drum_core', 'sign_canal', 'sign_opa', 'sign_billboard', 'hyatt_sign'].forEach(hide);
      { const o = root.getObjectByName('drum_ring0'); if (o && o.geometry.index) { const g0 = o.geometry, P = g0.attributes.position, I = g0.index.array, keep = [], v = new THREE.Vector3(); o.updateMatrixWorld(true);
          for (let i = 0; i < I.length; i += 3) { let cx = 0, cz = 0; for (let k = 0; k < 3; k++) { v.fromBufferAttribute(P, I[i + k]).applyMatrix4(o.matrixWorld); cx += v.x / 3; cz += v.z / 3; } if (Math.hypot(cx - C.x, cz - C.z) > 14) keep.push(I[i], I[i + 1], I[i + 2]); }
          g0.setIndex(keep); } }
      const G = new THREE.Group(); G.name = 'canalRiver'; root.add(G);
      const mk = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; G.add(m); return m; };
      // 1) 하부 원통: 붉은 주황 바탕의 벽화(태양·소용돌이·별)
      { const c = document.createElement('canvas'); c.width = 2048; c.height = 512; const g = c.getContext('2d'); g.fillStyle = '#c9472c'; g.fillRect(0, 0, 2048, 512);
        let r = 7; const R = () => (r = (r * 16807) % 2147483647) / 2147483647;
        for (let k = 0; k < 14; k++) { const x = R() * 2048, y = 120 + R() * 220, rad = 30 + R() * 55; const t = k % 4;
          if (t === 0) { ['#f3c33c', '#e4572e', '#f7e07a', '#2b6cb3'].forEach((col, j) => { g.strokeStyle = col; g.lineWidth = 9; g.beginPath(); g.arc(x, y, rad - j * 12, 0, 7); g.stroke(); }); }
          else if (t === 1) { g.strokeStyle = '#f6efe0'; g.lineWidth = 6; g.beginPath(); for (let a = 0; a < 18; a += .2) { const rr = a * rad / 18; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.stroke(); }
          else if (t === 2) { g.fillStyle = '#f2d03f'; g.beginPath(); for (let a = 0; a < 10; a++) { const rr = a % 2 ? rad * .4 : rad; g.lineTo(x + Math.cos(a * Math.PI / 5 - 1.57) * rr, y + Math.sin(a * Math.PI / 5 - 1.57) * rr); } g.fill(); }
          else { g.fillStyle = '#3c8d6e'; g.beginPath(); g.arc(x, y, rad * .5, 0, 7); g.fill(); g.strokeStyle = '#f6efe0'; g.lineWidth = 5; g.beginPath(); g.arc(x, y, rad * .75, 0, 7); g.stroke(); } }
        g.fillStyle = '#2e3236'; g.fillRect(0, 400, 2048, 112); g.fillStyle = 'rgba(190,210,225,.55)'; for (let x = 8; x < 2048; x += 96) g.fillRect(x, 410, 84, 96);
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
        mk(new THREE.CylinderGeometry(10.2, 10.2, 9.8, 64, 1, true), new THREE.MeshStandardMaterial({ map: t, roughness: .7, side: THREE.DoubleSide }), C.x, 4.9, C.z); }
      // 2) 파란 접시형 캐노피(남북으로 긴 타원, 북쪽으로 더 뻗음) + 하늘색 방사형 트러스
      { const prof = [[10, 9.6], [13.5, 10.4], [17.5, 11.7], [21, 13.1], [22.6, 13.9], [22.9, 14.6], [22.2, 14.8], [10, 14.4]].map(([r, y]) => new THREE.Vector2(r, y));
        const dish = mk(new THREE.LatheGeometry(prof, 72), new THREE.MeshStandardMaterial({ color: 0x2c4aa6, roughness: .45, metalness: .25, side: THREE.DoubleSide }), C.x, 0, C.z + 2.5);
        dish.scale.set(1, 1, 1.32);
        const rim = mk(new THREE.TorusGeometry(22.75, .32, 8, 96), new THREE.MeshStandardMaterial({ color: 0x8fc4ea, roughness: .4, metalness: .3 }), C.x, 14.25, C.z + 2.5); rim.rotation.x = Math.PI / 2; rim.scale.set(1, 1.32, 1);
        const sm = new THREE.MeshStandardMaterial({ color: 0x6fb2e6, roughness: .45, metalness: .35 }), up = new THREE.Vector3(0, 1, 0);
        for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2, p0 = new THREE.Vector3(C.x + Math.cos(a) * 10.1, 4.2, C.z + Math.sin(a) * 10.1), p1 = new THREE.Vector3(C.x + Math.cos(a) * 21.5, 13.4, C.z + 2.5 + Math.sin(a) * 21.5 * 1.32);
          const d = p1.clone().sub(p0), m = mk(new THREE.CylinderGeometry(.22, .3, d.length(), 8), sm, 0, 0, 0); m.position.copy(p0).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(up, d.normalize());
          const p2 = new THREE.Vector3(C.x + Math.cos(a) * 10.1, 9.8, C.z + Math.sin(a) * 10.1), e = p1.clone().sub(p2), n = mk(new THREE.CylinderGeometry(.16, .16, e.length(), 6), sm, 0, 0, 0); n.position.copy(p2).addScaledVector(e, .5); n.quaternion.setFromUnitVectors(up, e.normalize()); } }
      // 3) 주황 플레어 링 6단 (위가 좁고 아래 끝이 바깥으로 벌어진 그릇을 엎어 쌓은 형태)
      { const core = new THREE.MeshStandardMaterial({ color: 0xb23a16, roughness: .6 }), ring = new THREE.MeshStandardMaterial({ color: 0xe8501a, roughness: .5, metalness: 0, side: THREE.DoubleSide });
        mk(new THREE.CylinderGeometry(9.1, 9.1, 14, 48), core, C.x, 21.6, C.z);
        for (let k = 0; k < 6; k++) { const y0 = 14.8 + k * 2.2; const prof = [[9.1, y0 + 2.1], [9.6, y0 + 1.95], [11.2, y0 + .7], [11.7, y0 + .15], [11.6, y0], [9.1, y0]].map(([r, y]) => new THREE.Vector2(r, y));
          mk(new THREE.LatheGeometry(prof, 64), ring, C.x, 0, C.z); } }
      // 4) 회색 가로 리브 원통 + 상부 캡
      { const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d'); for (let y = 0; y < 256; y += 16) { g.fillStyle = '#c9cdd0'; g.fillRect(0, y, 64, 10); g.fillStyle = '#7e8488'; g.fillRect(0, y + 10, 64, 6); }
        const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(24, 1);
        mk(new THREE.CylinderGeometry(8.9, 8.9, 6.4, 64, 1, true), new THREE.MeshStandardMaterial({ map: t, roughness: .45, metalness: .5 }), C.x, 31.6, C.z);
        mk(new THREE.CylinderGeometry(8.9, 8.9, .5, 48), new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: .5, metalness: .4 }), C.x, 35, C.z); }
      // 5) 입체 로고들
      if (canalIm) { const m = logo3D(canalIm, { h: 8.2, depth: .5, res: 170, dayEI: .12 }); if (m) { m.position.set(C.x + 22.4, 16.6, C.z + 1); m.rotation.y = Math.PI / 2; G.add(m); } }
      { const c = document.createElement('canvas'); c.width = 1024; c.height = 300; const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.font = '300 150px "Helvetica Neue",Helvetica,Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        const sp = (txt, y) => { const ch = [...txt], gap = 40; let w = ch.reduce((a, q) => a + g.measureText(q).width, 0) + gap * (ch.length - 1), x = 512 - w / 2; g.textAlign = 'left'; ch.forEach(q => { g.fillText(q, x, y); x += g.measureText(q).width + gap; }); };
        sp('GRAND', 78); sp('HYATT', 226); const m = logo3D(c, { h: 3.4, depth: .18, res: 150, dayEI: .2 }); if (m) { m.position.set(-349.9, 39.2, -180); m.rotation.y = Math.PI / 2; G.add(m); } }
      // ── 강변 정면(남측 OPA 동): 모델 표면을 레이캐스트로 실측한 정면선 — A: (-361.1,-304)→(-361.1,-316) 법선 +x, B: (-361.1,-316)→(-379.9,-382) 법선 (0.963,-0.271)
      //    (사진 대조: 사용자 사진 1·3·4) 아래 0~22m 베이지 타일, OPA 블록(A·모서리)은 36m까지 베이지, B 22~36m는 파란 띠 주차층, 그 위 36~46m 회색 리브 상부동 — 코카콜라 판은 이 상부동 정면에 붙는다
      const PA0 = [-361.1, -304], PA1 = [-361.1, -316], PB1 = [-379.9, -382], LB = Math.hypot(PB1[0] - PA1[0], PB1[1] - PA1[1]);
      const dB = [(PB1[0] - PA1[0]) / LB, (PB1[1] - PA1[1]) / LB], nB = [-dB[1], dB[0]].map(v => v), nBf = nB[0] < 0 ? [-nB[0], -nB[1]] : nB, rotB = Math.atan2(nBf[0], nBf[1]);
      const onB = (s, o, y) => new THREE.Vector3(PA1[0] + dB[0] * s + nBf[0] * o, y, PA1[1] + dB[1] * s + nBf[1] * o);
      const onA = (z, o, y) => new THREE.Vector3(PA0[0] + o, y, z);
      const faceTex = (draw, w, h, rx = 1, ry = 1) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); return t; };
      // 베이지 타일(가로 줄눈 + 드문 창) / 주차층(어두운 개구부 + 파란 띠 + 흰 기둥) / 회색 리브
      const beige = faceTex((g, w, h) => { g.fillStyle = '#a58f7c'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = y % 64 ? '#957f6d' : '#836e5d'; g.fillRect(0, y, w, 2); } for (let x = 0; x < w; x += 64) { g.fillStyle = 'rgba(120,108,98,.35)'; g.fillRect(x, 0, 1, h); } }, 256, 256);
      const park = faceTex((g, w, h) => { g.fillStyle = '#474c53'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(150,156,162,.35)'; g.fillRect(0, 0, w, h); for (let x = 0; x < w; x += 128) { g.fillStyle = '#d9dcdc'; g.fillRect(x, 0, 10, h); } for (const y of [20, 100, 180]) { g.fillStyle = '#3d55a6'; g.fillRect(0, y, w, 26); g.fillStyle = '#c9ccd0'; g.fillRect(0, y + 26, w, 4); } g.fillStyle = '#a58f7c'; g.fillRect(0, 230, w, 26); }, 256, 256);
      const ribs = faceTex((g, w, h) => { g.fillStyle = '#a9adb0'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 8) { g.fillStyle = '#8e9396'; g.fillRect(0, y, w, 3); } }, 64, 128);
      const wallPlane = (tex, w, h, pos, rot, rx, ry) => { const t = tex.clone(); t.needsUpdate = true; t.repeat.set(rx, ry); const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, roughness: .8 })); m.position.copy(pos); m.rotation.y = rot; m.receiveShadow = true; G.add(m); return m; };
      // 모서리 2면 + A + B 아래층 베이지, A·모서리 22~36 베이지, B 22~36 주차층
      for (const [p, q] of [[[-352.5, -292], [-355.8, -298]], [[-355.8, -298], [-361.1, -304]]]) { const L = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = -(q[1] - p[1]) / L, nz = (q[0] - p[0]) / L, f = nx < 0 ? -1 : 1;
        wallPlane(beige, L + .2, 36, new THREE.Vector3((p[0] + q[0]) / 2 + nx * f * .08, 18, (p[1] + q[1]) / 2 + nz * f * .08), Math.atan2(nx * f, nz * f), L / 8, 36 / 8); }
      wallPlane(beige, 12.2, 36, onA(-310, .08, 18), Math.PI / 2, 12 / 8, 36 / 8);
      wallPlane(beige, LB + .2, 22, onB(LB / 2, .08, 11), rotB, LB / 8, 22 / 8);
      wallPlane(park, LB + .2, 14, onB(LB / 2, .08, 29), rotB, LB / 10, 1);
      // 회색 리브 상부동: 정면선에서 1.5m 물러나 36→46m, 깊이 24m
      { const pts = [onB(0, -1.5, 0), onB(LB, -1.5, 0), onB(LB, -25.5, 0), onB(0, -25.5, 0)]; const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p.x, -p.z)));
        const geo = new THREE.ExtrudeGeometry(sh, { depth: 10, bevelEnabled: false }); geo.rotateX(-Math.PI / 2); geo.translate(0, 36, 0);
        const t = ribs.clone(); t.needsUpdate = true; t.repeat.set(1, 1);
        const box = new THREE.Mesh(geo, [new THREE.MeshStandardMaterial({ color: 0x9da2a5, roughness: .6 }), new THREE.MeshStandardMaterial({ color: 0xa6aaad, roughness: .55, metalness: .3 })]); box.castShadow = box.receiveShadow = true; G.add(box);
        wallPlane(ribs, LB, 10, onB(LB / 2, -1.45, 41), rotB, LB / 2, 1);
        { const m = new THREE.Mesh(new THREE.BoxGeometry(LB + 13, .35, .35), new THREE.MeshStandardMaterial({ color: 0xd8dadb })); m.position.copy(onB(LB / 2 - 6, -1.3, 46)); m.rotation.y = rotB; G.add(m); }
        // A·모서리 위도 상부동 연장
        const a = new THREE.Mesh(new THREE.BoxGeometry(20, 10, 13), new THREE.MeshStandardMaterial({ color: 0xa3a7aa, roughness: .6, metalness: .25 })); a.position.set(-372.6 + 0, 41, -305); G.add(a);
        wallPlane(ribs, 13, 10, new THREE.Vector3(-362.55, 41, -305), Math.PI / 2, 6, 1); }
      // OPA: 베이지 OPA 블록(A면) 상부 중앙, 흰 입체 글자 (사진: 블록 상단 아래, 글자 높이 ≈ 3.4m)
      if (opaIm) { const m = logo3D(opaIm, { h: 3.4, depth: .3, tint: '#ffffff', res: 160, dayEI: .2, side: 0xc9cccf }); if (m) { m.position.copy(onA(-310, .1, 30.6)); m.rotation.y = Math.PI / 2; G.add(m); } }
      // 6) 코카콜라 판: 상부동 정면, OPA 블록 오른쪽 끝(B 시작)부터 약 36m. 붉은 상자(높이 8.8, 두께 1.2) + 오른쪽 원판(지름 12, 두께 1.9)이 상자 앞·위·아래로 튀어나옴
      { const red = new THREE.MeshStandardMaterial({ color: 0xd5121c, roughness: .45, metalness: .05 }), redD = new THREE.MeshStandardMaterial({ color: 0xa50e16, roughness: .5 });
        const S0 = 1, S1 = 37, yB = 41.2, boxH = 8.8;
        const box = new THREE.Mesh(new THREE.BoxGeometry(S1 - S0, boxH, 1.2), [redD, redD, redD, redD, red, redD]); box.position.copy(onB((S0 + S1) / 2, -1.5 + .6, yB)); box.rotation.y = rotB; box.castShadow = true; G.add(box);
        // 영상 패널(왼쪽, 검은 테 + 화면). 화면: 사진 3의 「LOVE HAKATA」
        { const scr = faceTex((g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#f6c9d6'); gr.addColorStop(1, '#fbe9b8'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
            g.fillStyle = '#d2223b'; g.font = '800 150px "Helvetica Neue",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('LOVE', w / 2, h * .36); g.fillText('HAKATA', w / 2, h * .68);
            g.fillStyle = 'rgba(210,34,59,.85)'; for (let x = 40; x < w; x += 70) g.fillRect(x, h - 38, 40, 14); }, 1024, 640);
          const sm = new THREE.MeshStandardMaterial({ map: scr, emissiveMap: scr, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.2 : .55, roughness: .3 }); sm.userData.dayEI = .55; (world.signMats = world.signMats || []).push(sm);
          const fr = new THREE.Mesh(new THREE.BoxGeometry(10.4, 6.9, .35), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: .5 })); fr.position.copy(onB(S0 + 9.2, -.3 + .1, yB)); fr.rotation.y = rotB; G.add(fr);
          const sc = new THREE.Mesh(new THREE.PlaneGeometry(9.8, 6.2), sm); sc.position.copy(onB(S0 + 9.2, -.3 + .29, yB)); sc.rotation.y = rotB; G.add(sc); }
        // 원판: 흰 테두리 링 + 붉은 면 + 흰 입체 Coca-Cola 로고
        { const sD = S1 - 6.8, R = 6, dc = onB(sD, -1.5 + .95, yB + .4);
          const disc = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 1.9, 72), [redD, red, redD]); disc.position.copy(dc); disc.rotation.set(Math.PI / 2, 0, 0); disc.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), rotB); disc.castShadow = true;
          // CylinderGeometry 축(y)을 정면 법선으로
          disc.rotation.set(0, 0, 0); disc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nBf[0], 0, nBf[1])); G.add(disc);
          const white = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: .35, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? .9 : .05 }); white.userData.dayEI = .05; (world.signMats = world.signMats || []).push(white);
          const ring = new THREE.Mesh(new THREE.TorusGeometry(R - .38, .26, 10, 96), white); ring.position.copy(onB(sD, -1.5 + .95 + .95, yB + .4)); ring.rotation.y = rotB; G.add(ring);
          const ring2 = new THREE.Mesh(new THREE.CylinderGeometry(R + .02, R + .02, .5, 72, 1, true), white); ring2.position.copy(onB(sD, -1.5 + .95 + .7, yB + .4)); ring2.quaternion.copy(disc.quaternion); G.add(ring2);
          if (cokeIm) { const lg = logo3D(cokeIm, { h: 3.1, depth: .22, tint: '#ffffff', res: 170, dayEI: .1, side: 0xdedede }); if (lg) { lg.position.copy(onB(sD, -1.5 + .95 + .95, yB + .4)); lg.rotation.y = rotB; G.add(lg); } } }
        // 뒤 철골 가대(상부동 지붕 위로 보이는 부분)
        const st = new THREE.MeshStandardMaterial({ color: 0x6b7075, metalness: .6, roughness: .45 });
        for (let s = S0 + 1; s <= S1; s += 4) { const m = new THREE.Mesh(new THREE.BoxGeometry(.3, 2.2, 3.2), st); m.position.copy(onB(s, -3.4, 46.2)); m.rotation.y = rotB; G.add(m); } }
      // 7) XEBIO 상자 간판: OPA 블록 아래쪽(사진 1: OPA 오른쪽 아래, 약 13m)
      if (xebIm) { const t = new THREE.CanvasTexture(xebIm); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : .3, roughness: .5 }); m.userData.dayEI = .3; (world.signMats = world.signMats || []).push(m);
        const ar = xebIm.width / xebIm.height, w = Math.min(10.5, 1.8 * ar), dk = new THREE.MeshStandardMaterial({ color: 0x1d1f22 });
        const b = new THREE.Mesh(new THREE.BoxGeometry(.4, 1.8, w), [m, dk, dk, dk, dk, dk]); b.position.copy(onA(-310, .28, 13.2)); G.add(b); }
      // 8) meiji 광고탑: 사용자 사진(2011, 정면)에서 판 영역을 원근 보정해 잘라낸 원본 이미지(models/meiji_bulgaria.jpg) + 판 상자·하부 점검 통로·조명 팔·사각 기둥 2개·뒤 트러스
      const waterX = z => { for (let x = -347; x < -250; x += .5) if (isWater(x, z)) return x; return -322; };
      { const mt = new THREE.TextureLoader().load('models/meiji_bulgaria.jpg?v=1'); mt.colorSpace = THREE.SRGBColorSpace; mt.anisotropy = 8;
        const fm = new THREE.MeshStandardMaterial({ map: mt, emissiveMap: mt, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? .9 : .04, roughness: .55 }); fm.userData.dayEI = .04; (world.signMats = world.signMats || []).push(fm);
        const W = 15.4, Hb = W / 1.766, yb = 8.6, zc = -331, xc = waterX(zc) - 9, ang = rotB, ux = Math.cos(ang), uz = -Math.sin(ang), fx = Math.sin(ang), fz = Math.cos(ang);
        const at = (u, f, y) => new THREE.Vector3(xc + ux * u + fx * f, y, zc + uz * u + fz * f);
        const grey = new THREE.MeshStandardMaterial({ color: 0x55595d, metalness: .55, roughness: .45 }), white = new THREE.MeshStandardMaterial({ color: 0xeef0f1, roughness: .5 });
        const add = (geo, mat, p) => { const m = new THREE.Mesh(geo, mat); m.position.copy(p); m.rotation.y = ang; m.castShadow = true; G.add(m); return m; };
        add(new THREE.BoxGeometry(W + .5, Hb + .5, .25), white, at(0, -.05, yb + Hb / 2));                         // 흰 테두리
        add(new THREE.BoxGeometry(W + .5, Hb + .5, .9), grey, at(0, -.62, yb + Hb / 2));                           // 판 상자 몸체
        const face = add(new THREE.PlaneGeometry(W, Hb), fm, at(0, .085, yb + Hb / 2)); face.castShadow = false;
        for (let k = 0; k < 4; k++) add(new THREE.BoxGeometry(.18, Hb + 1.5, .18), grey, at(-W / 2 + 1 + k * (W - 2) / 3, -1.6, yb + Hb / 2 - .2)); // 뒤 트러스 세로재
        for (const y of [yb + 1, yb + Hb - 1]) add(new THREE.BoxGeometry(W, .18, .18), grey, at(0, -1.6, y));
        add(new THREE.BoxGeometry(W + 1, .15, 1.3), grey, at(0, .2, yb - .45));                                     // 점검 통로 그레이팅
        add(new THREE.BoxGeometry(W + 1, .06, .06), grey, at(0, .82, yb + .5)); for (let u = -W / 2; u <= W / 2 + .1; u += 1.1) add(new THREE.BoxGeometry(.05, 1, .05), grey, at(u, .82, yb));
        for (let u = -W / 2 + 1.5; u < W / 2; u += 3.2) { add(new THREE.BoxGeometry(.08, .08, 1.4), grey, at(u, .9, yb + .2)); add(new THREE.BoxGeometry(.5, .25, .35), white, at(u, 1.55, yb + .25)); } // 조명 팔
        for (const u of [-W * .27, W * .27]) { add(new THREE.BoxGeometry(.95, yb - .5, .95), grey, at(u, -.9, (yb - .5) / 2)); const p = at(u, -.9, 0); addCollider(p.x, p.z, .9);
          add(new THREE.BoxGeometry(1.8, .5, 1.8), new THREE.MeshStandardMaterial({ color: 0x9a9893, roughness: .9 }), at(u, -.9, .25)); }
        add(new THREE.BoxGeometry(W * .6, .5, .5), grey, at(0, -.9, yb - .75)); }
      // 9) 석등(강가, 드럼 북서 앞) — 기단 2단·간주·중대·화대(火袋)·삿갓·보주
      { const wx = waterX(-268), x = wx - 3.5, z = -268, sm = new THREE.MeshStandardMaterial({ color: 0x6f6c66, roughness: .95 }), dk = new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: .9 });
        mk(new THREE.BoxGeometry(2.6, .7, 2.6), sm, x, .35, z); mk(new THREE.BoxGeometry(2, .6, 2), sm, x, 1, z); mk(new THREE.CylinderGeometry(.5, .6, 3.4, 12), sm, x, 3, z);
        mk(new THREE.BoxGeometry(1.7, .5, 1.7), sm, x, 4.95, z); mk(new THREE.BoxGeometry(1.25, 1.3, 1.25), sm, x, 5.85, z); mk(new THREE.BoxGeometry(1.28, .7, .8), dk, x, 5.85, z); mk(new THREE.BoxGeometry(.8, .7, 1.28), dk, x, 5.85, z);
        const rf = mk(new THREE.ConeGeometry(1.75, 1.1, 4), sm, x, 7.05, z); rf.rotation.y = Math.PI / 4; mk(new THREE.SphereGeometry(.32, 12, 8), sm, x, 7.85, z); addCollider(x, z, 1.4); }
    } catch (e) { console.warn('canalRiver', e); }
  }, undefined, e => console.warn('canalcity.glb', e));
}
// JR 하카타시티(하카타역 빌딩) — Hero volume (models/hakata.glb): OSM 실측 외곽 + PLATEAU 높이, 흰 세로 루버(서·북·남)·회색 리브 패널(동, 선로 쪽)·열주 1층·옥상 츠바메노모리 광장
// 서쪽 정면(시계·博多駅·JR博多city·阪急·HANDS·아치 캐노피)은 buildHakataStation()이 이 볼륨 앞에 그대로 얹는다.
function buildHakataHero() {
  new GLTFLoader().load('models/hakata.glb?v=2', g => {
    const root = g.scene; root.position.y = groundY; const night = [];
    root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; const mt = o.material; if (mt.map) mt.map.anisotropy = 8;
      if (mt.emissiveMap) { mt.emissive = new THREE.Color(1, 1, 1); mt.emissiveIntensity = 0; night.push(mt); }
      if (!/^(hkLeaf|hkTrunk|hkRail)$/.test(mt.name)) { try { o.geometry.computeBoundsTree(); } catch (e) {} colliders.push(o); } });
    scene.add(root); world.hakataHero = root; world.heroNight = (world.heroNight || []).concat(night); applyEnv();
  }, undefined, e => console.warn('hakata.glb', e));
}
// 텐진 히어로 — models/tenjin.glb: ONE FUKUOKA BLDG.(짙은 유리·검은 프레임·목재 크라운·돌출 유리 박스, 97m), 다이마루(테라코타 타일)·엘가라·파사주 유리 아트리움,
// 이와타야 본관·신관(베이지 석재), 후쿠오카 파르코 본관·신관·별관(흰 메탈 패널). 외곽 OSM, 높이 PLATEAU. 백화점 로고는 기존 DEPT_AT 간판이 이 벽에 붙는다.
function buildTenjinHero() {
  new GLTFLoader().load('models/tenjin.glb?v=1', g => {
    const root = g.scene; root.position.y = groundY; const night = [];
    root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; const mt = o.material; if (mt.map) mt.map.anisotropy = 8;
      if (mt.emissiveMap) { mt.emissive = new THREE.Color(1, 1, 1); mt.emissiveIntensity = 0; night.push(mt); }
      try { o.geometry.computeBoundsTree(); } catch (e) {} colliders.push(o); });
    // 새 모델로 바꾼 옛 조각(파르코·이와타야 본관/신관·다이마루)은 화면에 넣기 전에 바로 뺀다. 예전에는 0.5초 간격 확인이 2분에서 끝나서, 이 파일이 그보다 늦게 오면 옛 조각이 새 모델 위에 그대로 겹쳐 남았음.
    { const kill = []; root.traverse(o => { if (o.isMesh && /^(parco[NSA]|iwaMain|iwaNew|one)_/.test(o.name)) kill.push(o); }); for (const o of kill) { o.parent.remove(o); const i = colliders.indexOf(o); if (i >= 0) colliders.splice(i, 1); }
      for (const o of root.children) if (/^dai/.test(o.name)) { o.visible = false; o.traverse(m => { const i = colliders.indexOf(m); if (i >= 0) colliders.splice(i, 1); }); } world.tenjinFixed = true; world.tenjinKilled = kill.length; }
    scene.add(root); world.tenjinHero = root; world.heroNight = (world.heroNight || []).concat(night); applyEnv();
  }, undefined, e => console.warn('tenjin.glb', e));
}
// KITTE博多(博多マルイ)·JRJP博多ビル — models/kitte.glb: 옅은 녹회색 유리 + 촘촘한 흰 핀, 광장 쪽 2층 데크·캐노피 띠. 로고: KITTE(Commons 공식 로고)·OIOI(MARUI 공식 로고, 흰색)
function buildKitteHero() {
  new GLTFLoader().load('models/kitte.glb?v=1', async g => {
    const root = g.scene; root.position.y = groundY; const night = [], signs = {};
    root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; const mt = o.material; if (mt.map) mt.map.anisotropy = 8;
      if (mt.emissiveMap) { mt.emissive = new THREE.Color(1, 1, 1); mt.emissiveIntensity = 0; night.push(mt); }
      if (mt.name.startsWith('sign_')) signs[mt.name] = o; else if (mt.name !== 'ktRail') { try { o.geometry.computeBoundsTree(); } catch (e) {} colliders.push(o); } });
    scene.add(root); world.kitteHero = root; world.heroNight = (world.heroNight || []).concat(night); applyEnv();
    const kit = await heroImg('https://upload.wikimedia.org/wikipedia/commons/b/b1/KITTE_Hakata_logo.png'), oi = await heroImg('https://upload.wikimedia.org/wikipedia/commons/thumb/8/8c/MARUI_logo.svg/960px-MARUI_logo.svg.png');
    const set = (k, tex, dayEI = .12) => { const o = signs[k]; if (!o || !tex) return; o.material = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : dayEI, transparent: true, roughness: .5, side: THREE.DoubleSide }); o.material.userData.dayEI = dayEI; (world.signMats = world.signMats || []).push(o.material); };
    if (kit) { set('sign_kitte', heroLogoCanvas(kit, 1024, 420, null, .04)); set('sign_kitte_w', heroLogoCanvas(kit, 1024, 340, null, .04)); }
    // MARUI 로고는 선이 가늘어 원거리에서 'I'가 사라짐 → 실제 간판처럼 굵게(외곽 확장) 흰색으로
    const boldOI = (w, h, pad, flip) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); const s = Math.min(w * (1 - 2 * pad) / oi.width, h * (1 - 2 * pad) / oi.height), iw = oi.width * s, ih = oi.height * s, r = Math.max(2, h * .022);
      for (let a = 0; a < 16; a++) g.drawImage(oi, (w - iw) / 2 + Math.cos(a / 16 * 6.283) * r, (h - ih) / 2 + Math.sin(a / 16 * 6.283) * r, iw, ih);
      g.globalCompositeOperation = 'source-in'; g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = !!flip; return t; };
    if (oi) { set('sign_oioi', boldOI(1024, 380, .06), .5); set('sign_oioi2', boldOI(1024, 256, .08), .5);
      // 서쪽 면: 사진(Commons 'Kitte Hakata SE from Hakata Station Hakata Exit INT', 2025)처럼 KITTE 아래 OIOI
      const m = new THREE.MeshStandardMaterial({ map: boldOI(1024, 380, .06, true), emissiveMap: null, emissive: 0xffffff, emissiveIntensity: .5, transparent: true, roughness: .5 }); m.emissiveMap = m.map; m.userData.dayEI = .5; (world.signMats = world.signMats || []).push(m);
      const w = new THREE.Mesh(new THREE.PlaneGeometry(9, 3.34), m); w.position.set(-1154.25, groundY + 51.4, -272); w.rotation.y = Math.PI / 2; root.add(w); w.position.y = 51.4; }
  }, undefined, e => console.warn('kitte.glb', e));
}
// 아크로스 후쿠오카 — 2026-12 다시 제작 (이전: PLATEAU LOD2 덩어리에 유리 사진 한 장 + 공 모양 나무)
function buildAcros() {
  // アクロス福岡 — 天神1-1-1, 1995 개관, 지상 14층·지하 4층, 높이 60m. Emilio Ambasz + 日本設計 + 竹中工務店
  //  형태·치수: PLATEAU 福岡市 2024 LOD2 측량 메시(bldg_02d292a5)를 0.5m 격자 높이맵으로 풀어 읽음 — 공개된 공식 평면·단면 도면은 찾지 못함
  //   · 공원 쪽 정면을 따라 u(동쪽 +), 직각으로 v(북쪽 +). 정면 118.4m, 깊이 102m. 서면은 직선, 동면은 강을 따라 휘어짐(EP)
  //   · 정원 단 12개 + 옥상: 높이 LV, 각 단이 시작되는 v는 서쪽 끝 SW·동쪽 끝 SE (단이 정면과 약 1° 어긋나 있음)
  //   · 석재 문: 정면 폭 21m → 뒤로 갈수록 좁아지는 사다리꼴(깊이 21.6m), 앞 21m → 7.5m 뒤 16.6m로 기울어진 윗면
  //   · 유리 아트리움: 반원통. 잘린 평면이 동쪽을 보고 거의 정남북으로 놓임(측량 메시의 D자 외곽에서 중심·방향을 읽음)
  //     크기는 공원 잔디밭 정면 사진 2장에서 잼 — 석재 문(폭 21m)과 옥상부 벽(폭 84m)의 겉보기 비로 촬영 거리를 구한 뒤 환산: 반지름 약 16m, 꼭대기 52~54m → 16m·53m (측량 메시는 17.2m·50.9m)
  //  외관: 사용자 제공 사진 12장 + Wikimedia Commons 'Acros Fukuoka' 사진(북서·북동 모서리, 강 쪽 동면, 계단, 석재 문 안쪽) + Ambasz 설명문(Archello)
  //   · 북면: 줄무늬 유리 + 위로 내민 처마, 3개 층 높이 흰 석재 저층부(양 끝), 가운데 4개 층 높이 사각 홈
  //   · 동·서면: 층마다 기울어진 유리 띠 + 차양처럼 내민 루버, 남쪽 끝마다 흰 콘크리트 날개벽이 계단처럼 올라감
  //   · 석재 문의 삼각 개구부: 사진에서 꼭짓점이 문 높이의 약 68%, 밑변이 높이의 약 0.84배
  //  추정: 삼각 개구부·북면 홈의 정확한 치수, 측면 유리의 기울기·차양 돌출, 저층부 창 배열, 계단 위치(아트리움 좌우 두 줄이라는 것만 확인), 식재 배치, 정면 기둥·연못 위치
  const G = groundY, grp = new THREE.Group(); grp.name = 'FK_ACROS'; scene.add(grp); world.acros = grp;
  const O = [415, -65], UL = Math.hypot(.963, .27), U = [-.963 / UL, .27 / UL], V = [.27 / UL, .963 / UL];
  const w2 = (u, v) => [O[0] + U[0] * u + V[0] * v, O[1] + U[1] * u + V[1] * v], P3 = (u, v, y) => { const p = w2(u, v); return [p[0], G + y, p[1]]; };
  const LV = [0, 4.4, 10.8, 14.6, 18.2, 22.6, 26.9, 31.2, 35.2, 39.2, 43.1, 47.1, 51.9, 60.8];
  const SW = [0, 0, 6.2, 15.5, 22, 27.8, 33, 38.3, 45, 51.5, 57, 63.8, 69, 75.5], SE = [0, 0, 7.5, 14.5, 20.2, 26.4, 32, 37.1, 43.1, 50.6, 55.5, 61.5, 67.5, 75.5];
  const sv = (k, u) => SW[k] + (SE[k] - SW[k]) * Math.min(1, Math.max(0, u / 97));
  const EP = [[118.4, 0], [114, 10], [110, 20], [106.5, 30], [104, 40], [102, 50], [100.5, 60], [99.5, 70], [98.6, 85], [98.5, 102]];
  const Ev = v => { if (v <= 0) return EP[0][0] - .44 * v; for (let i = 0; i < EP.length - 1; i++) if (v <= EP[i + 1][1]) { const t = (v - EP[i][1]) / (EP[i + 1][1] - EP[i][1]); return EP[i][0] + (EP[i + 1][0] - EP[i][0]) * t; } return 98.5; };
  const Wv = v => .015 * v, VF = 100.6, VT = 101.8, IN = .8;
  // 석재 문 · 유리 반원통의 자리
  const GC = 58, GF = -.6, GB = 21, ghw = v => 10.6 - 4.5 * (v - GF) / (GB - GF), gtop = v => v <= 7.5 ? 21 - 4.4 * (v - GF) / (7.5 - GF) : 16.6;
  const DC = [62, 54.8], DR = 16, Dd = [-.232, .973], Dn = [-.973, -.232], DY0 = 30.5, DY1 = 53;
  const inDrum = (u, v, m = 0) => { const a = (u - DC[0]) * Dn[0] + (v - DC[1]) * Dn[1]; return a >= -m && Math.hypot(u - DC[0], v - DC[1]) <= DR + m; };
  const drumSpan = v => { let a = null, b = null; for (let u = 38; u <= 72; u += .1) if (inDrum(u, v)) { if (a === null) a = u; b = u; } return a === null ? null : [a, b]; };
  const std = (c, r, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
  const night = m => { (world.heroNight = world.heroNight || []).push(m); return m; };
  const frac = x => x - Math.floor(x), hash = (a, b, c = 0) => frac(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453);
  const rng = seed => { let s = seed * 9301 + 49297; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  // 석재 패널 줄눈 텍스처(한 칸 = 패널 한 장)
  const panelTex = (base, joint, n) => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, 128, 128); const R = rng(n);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${R() < .5 ? 0 : 255},${R() < .5 ? 0 : 255},${R() < .5 ? 0 : 255},.035)`; g.fillRect(R() * 128, R() * 128, 2 + R() * 3, 1 + R() * 2); }
    g.strokeStyle = joint; g.lineWidth = 3; g.strokeRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const M = { gl: std(0x6c8fb0, .08, { metalness: .78, envMapIntensity: 1.2 }), glL: night(std(0x6c8fb0, .08, { metalness: .65, emissive: 0xffe2b0, emissiveIntensity: 0 })),
    rg: std(0x3d4f58, .1, { metalness: .6 }), rgL: night(std(0x4a5a5e, .12, { metalness: .5, emissive: 0xb88a50, emissiveIntensity: 0 })),
    lv: std(0xc6cbce, .38, { metalness: .6 }), fr: std(0xe4e8ea, .45, { metalness: .4 }), conc: std(0xcdcbc3, .88), cor: std(0x8b8d8e, .55, { metalness: .35 }),
    win: std(0x26323a, .12, { metalness: .6 }), winL: night(std(0x2c3940, .15, { metalness: .5, emissive: 0xcfa870, emissiveIntensity: 0 })), dk: std(0x33383b, .7),
    pil: std(0xa7a6a0, .8), tun: night(std(0x3a2a22, .85, { emissive: 0x2a1a0c, emissiveIntensity: 0 })), tunE: night(std(0x1b1f22, .6, { emissive: 0xb88a50, emissiveIntensity: 0 })), roof: std(0x8f9193, .9), soil: std(0x33502a, 1), path: std(0xb3b0a8, .95),
    dg: std(0x9cc0c8, .07, { metalness: .6, envMapIntensity: 1.25 }), dgL: night(std(0x9cc0c8, .08, { metalness: .5, emissive: 0xc9bd98, emissiveIntensity: 0 })), water: std(0x4f7482, .08, { metalness: .5 }) };
  const Gm = {}; for (const k in M) Gm[k] = tbGeo();
  // UV가 있는 면(석재 패널용)
  const tgeo = () => { const pos = [], uv = []; return { tri(a, b, c, ta, tb, tc) { pos.push(...a, ...b, ...c); uv.push(...ta, ...tb, ...tc); }, quad(a, b, c, d, ta, tb, tc, td) { this.tri(a, b, c, ta, tb, tc); this.tri(a, c, d, ta, tc, td); },
    mesh(mat) { if (!pos.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; grp.add(m); } }; };
  const stG = tgeo(), gtG = tgeo(), wlG = tgeo();   // 흰 석재 저층부 · 회색 석재 문 · 옥상부 패널 벽
  const seg = (a, b, out) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; let n = [t[1], -t[0]]; if (n[0] * out[0] + n[1] * out[1] < 0) n = [-n[0], -n[1]];
    return { a, b, L, t, n, at: (s, o = 0) => [a[0] + t[0] * s + n[0] * o, a[1] + t[1] * s + n[1] * o], ax: [U[0] * t[0] + V[0] * t[1], U[1] * t[0] + V[1] * t[1]] }; };
  const quad = (g, p, q, y0, y1) => g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1));
  const quad4 = (g, a, b, c, d) => g.quad(P3(...a), P3(...b), P3(...c), P3(...d));
  const bar = (g, e, s0, s1, o, y0, y1, hp) => { const m = e.at((s0 + s1) / 2, o), w = w2(m[0], m[1]); g.box(w[0], w[1], G + y0, G + y1, e.ax, (s1 - s0) / 2, hp); };
  const tq = (g, e, s0, s1, o, y0, y1, ps) => { const p = e.at(s0, o), q = e.at(s1, o); g.quad(P3(p[0], p[1], y0), P3(q[0], q[1], y0), P3(q[0], q[1], y1), P3(p[0], p[1], y1), [s0 / ps, y0 / ps], [s1 / ps, y0 / ps], [s1 / ps, y1 / ps], [s0 / ps, y1 / ps]); };
  const cap = (poly, y, mat) => { const sh = new THREE.Shape(poly.map(p => { const w = w2(p[0], p[1]); return new THREE.Vector2(w[0], -w[1]); })), g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.position.y = G + y; m.receiveShadow = true; grp.add(m); };
  const sideLine = (s, v0, v1) => { if (s < 0) return [[Wv(v0), v0], [Wv(v1), v1]]; const p = [[Ev(v0), v0]]; for (const q of EP) if (q[1] > v0 + .5 && q[1] < v1 - .5) p.push([q[0], q[1]]); p.push([Ev(v1), v1]); return p; };
  // 구멍 뚫린 석재 벽: 칸마다 기둥·허리벽(패널) + 0.3m 들어간 창
  const punched = (e, sA, sB, o, y0, y1, bay, ww, sill, head, seed) => { const n = Math.max(1, Math.round((sB - sA) / bay)), w = (sB - sA) / n, a = (w - ww) / 2, PS = 1.2;
    for (let i = 0; i < n; i++) { const s0 = sA + w * i, s1 = s0 + w; tq(stG, e, s0, s0 + a, o, y0, y1, PS); tq(stG, e, s1 - a, s1, o, y0, y1, PS); if (sill > 0) tq(stG, e, s0 + a, s1 - a, o, y0, y0 + sill, PS); tq(stG, e, s0 + a, s1 - a, o, y1 - head, y1, PS);
      quad(hash(seed, i, y0) < .3 ? Gm.winL : Gm.win, e.at(s0 + a, o - .3), e.at(s1 - a, o - .3), y0 + sill, y1 - head);
      quad(Gm.conc, e.at(s0 + a, o), e.at(s0 + a, o - .3), y0 + sill, y1 - head); quad(Gm.conc, e.at(s1 - a, o - .3), e.at(s1 - a, o), y0 + sill, y1 - head);
      quad4(Gm.conc, [...e.at(s0 + a, o), y1 - head], [...e.at(s1 - a, o), y1 - head], [...e.at(s1 - a, o - .3), y1 - head], [...e.at(s0 + a, o - .3), y1 - head]); if (sill > 0) quad4(Gm.conc, [...e.at(s0 + a, o), y0 + sill], [...e.at(s1 - a, o), y0 + sill], [...e.at(s1 - a, o - .3), y0 + sill], [...e.at(s0 + a, o - .3), y0 + sill]); } };

  // ── 동·서면: 층마다 기울어진 유리 띠 + 차양 루버, 남쪽 끝 날개벽 ──
  const NB = 88;   // 이보다 북쪽의 1~3층은 모서리 석재 블록
  // 꺾이는 점에서 이웃 면이 벌어지지 않게, 꺾임 점마다 평균 법선으로 밀어낸 선
  const offLine = (line, s, o) => line.map((p, i) => { const n0 = i > 0 ? seg(line[i - 1], p, [s, 0]).n : null, n1 = i < line.length - 1 ? seg(p, line[i + 1], [s, 0]).n : null; let n = n0 && n1 ? [n0[0] + n1[0], n0[1] + n1[1]] : (n0 || n1); const L = Math.hypot(n[0], n[1]); n = [n[0] / L, n[1] / L]; const c = n0 && n1 ? n[0] * n0[0] + n[1] * n0[1] : 1; return [p[0] + n[0] * o / c, p[1] + n[1] * o / c]; });
  for (const s of [-1, 1]) for (let j = 1; j <= 13; j++) { const y0 = LV[j - 1], y1 = LV[j], vS = j === 1 ? 0 : sv(j, s < 0 ? 0 : 97), vN = j <= 3 ? NB : VF, line = sideLine(s, vS, vN);
    if (j === 13) { for (const [va, vb, yt] of [[75.5, 82, 55.4], [82, VF, y1]]) { const Bn = offLine(sideLine(s, va, vb), s, -IN); for (let i = 0; i < Bn.length - 1; i++) quad(Gm.cor, Bn[i], Bn[i + 1], y0, yt); } continue; }
    const A = offLine(line, s, -IN - .5), Bn = offLine(line, s, -IN), Cn = offLine(line, s, .45);
    for (let i = 0; i < line.length - 1; i++) { const e = seg(line[i], line[i + 1], [s, 0]);
      if (j === 1) { punched(e, 0, e.L, -IN, y0, y1 - .5, 7.2, 4.4, 0, 1.0, s + 3 + i); tq(stG, e, 0, e.L, -IN, y1 - .5, y1 + .25, 1.2); continue; }
      quad4(Gm[hash(j, i, s) < .22 ? 'glL' : 'gl'], [...A[i], y0 + .25], [...A[i + 1], y0 + .25], [...Bn[i + 1], y1 - .1], [...Bn[i], y1 - .1]);
      quad(Gm.lv, Bn[i], Bn[i + 1], y1 - .1, y1 + .25); quad4(Gm.lv, [...Bn[i], y1 + .25], [...Bn[i + 1], y1 + .25], [...A[i + 1], y1 + .25], [...A[i], y1 + .25]);
      quad4(Gm.fr, [...Bn[i], y1 - .1], [...Bn[i + 1], y1 - .1], [...Cn[i + 1], y1 - 1.0], [...Cn[i], y1 - 1.0]); bar(Gm.fr, e, -.04, e.L + .04, .45, y1 - 1.08, y1 - .94, .05);   // 차양
      for (const t of [.34, .66]) { const yy = y0 + .25 + t * (y1 - y0 - .35); bar(Gm.fr, e, -.03, e.L + .03, -IN - .5 + .5 * t + .05, yy - .035, yy + .035, .04); } }
    if (j >= 2 && j <= 12) { const e0 = seg(line[0], line[1], [s, 0]), w = w2(...e0.at(-.22, -.5)); Gm.conc.box(w[0], w[1], G + y0, G + y1 + 1.3, e0.ax, .26, 1.2); }
    if (j <= 12) { const vT = sv(j + 1, s < 0 ? 0 : 97), pl = sideLine(s, vS, vT); for (let i = 0; i < pl.length - 1; i++) { const e = seg(pl[i], pl[i + 1], [s, 0]); bar(Gm.conc, e, 0, e.L, -IN + .1, y1, y1 + 1.0, .1); } } }
  // 모서리 석재 블록(동·서면 북쪽 끝, 1~3층) + 모서리 기둥
  for (const s of [-1, 1]) { const line = sideLine(s, NB, VF), e = seg(line[0], line[line.length - 1], [s, 0]); punched(e, 0, e.L, -IN, 0, 4.4, 3.15, 1.9, .2, .9, s + 11); punched(e, 0, e.L, -IN, 4.4, 10.8, 3.15, 1.9, 1.3, 1.5, s + 12); punched(e, 0, e.L, -IN, 10.8, 14.6, 3.15, 1.9, .9, .9, s + 13);
    const c = w2((s < 0 ? Wv(VF) + IN : Ev(VF) - IN), VF); Gm.lv.box(c[0], c[1], G + 14.6, G + 54.4, U, .22, .22); }

  // ── 북면(明治通り): 줄무늬 유리 + 가운데 사각 홈 + 석재 저층부 + 내민 처마 ──
  { const u0 = Wv(VF) + IN, u1 = Ev(VF) - IN, e = seg([u0, VF], [u1, VF], [0, 1]), L = e.L, r0 = 45.2 - u0, r1 = 54.8 - u0, RY0 = LV[7], RY1 = LV[11], RD = 3.5;
    const band = (sA, sB, y0, y1) => { const n = Math.max(1, Math.round((sB - sA) / 7.2)), w = (sB - sA) / n; for (let i = 0; i < n; i++) quad(hash(y0, i, sA) < .3 ? Gm.glL : Gm.gl, e.at(sA + w * i), e.at(sA + w * (i + 1)), y0, y1 - .3);
      bar(Gm.lv, e, sA, sB, .04, y1 - .3, y1, .06); const m = Math.max(1, Math.round((y1 - y0) / .8) - 1); for (let i = 0; i < m; i++) { const yy = y0 + (y1 - y0 - .3) * (i + 1) / (m + 1); bar(Gm.lv, e, sA, sB, .2, yy - .04, yy + .04, .17); } };
    for (let j = 4; j <= 12; j++) { const y0 = LV[j - 1], y1 = LV[j]; if (y0 >= RY0 - .01 && y1 <= RY1 + .01) { band(0, r0, y0, y1); band(r1, L, y0, y1); } else band(0, L, y0, y1); }
    band(0, L, LV[12], 54.4);
    // 사각 홈
    quad(Gm.win, e.at(r0, -RD), e.at(r1, -RD), RY0, RY1); quad(Gm.dk, e.at(r0, 0), e.at(r0, -RD), RY0, RY1); quad(Gm.dk, e.at(r1, -RD), e.at(r1, 0), RY0, RY1);
    for (const y of [RY0, RY1]) quad4(Gm.dk, [...e.at(r0, 0), y], [...e.at(r1, 0), y], [...e.at(r1, -RD), y], [...e.at(r0, -RD), y]);
    for (let j = 8; j <= 10; j++) bar(Gm.lv, e, r0, r1, -RD + .08, LV[j] - .15, LV[j] + .15, .05);
    // 처마(위로 갈수록 내민 회색 띠)
    quad4(Gm.cor, [u0 - IN, VF, 54.4], [u1 + IN, VF, 54.4], [u1 + IN, VT, 60.8], [u0 - IN, VT, 60.8]);
    for (const uu of [u0 - IN, u1 + IN]) quad4(Gm.cor, [uu, VF, 54.4], [uu, VT, 60.8], [uu, VF, 60.8], [uu, VF, 60.8]);
    // 저층부: 양 끝 석재(창 3줄), 가운데 들어간 출입구
    const s0 = 36, s1 = L - 36;
    for (const [a, b, sd] of [[0, s0, 21], [s1, L, 22]]) { punched(e, a, b, 0, 0, 4.4, 3.6, 2.2, .2, .9, sd); punched(e, a, b, 0, 4.4, 10.8, 3.6, 2.2, 1.3, 1.5, sd + 2); punched(e, a, b, 0, 10.8, 14.6, 3.6, 2.2, .9, .9, sd + 4); }
    band(s0, s1, 10.8, 14.6); quad(Gm.winL, e.at(s0, -2.6), e.at(s1, -2.6), 0, 10.8); quad(Gm.conc, e.at(s0, 0), e.at(s0, -2.6), 0, 10.8); quad(Gm.conc, e.at(s1, -2.6), e.at(s1, 0), 0, 10.8);
    quad4(Gm.conc, [...e.at(s0, 0), 10.8], [...e.at(s1, 0), 10.8], [...e.at(s1, -2.6), 10.8], [...e.at(s0, -2.6), 10.8]);
    for (let i = 1; i <= 3; i++) bar(Gm.pil, e, s0 + (s1 - s0) * i / 4 - .45, s0 + (s1 - s0) * i / 4 + .45, -.6, 0, 10.8, .45);
    for (const y of [3.6, 7.2]) bar(Gm.lv, e, s0, s1, -2.5, y - .06, y + .06, .05); }

  // ── 남쪽 계단식 정원: 층 앞벽(유리) + 화단 턱 + 단 바닥 ──
  const spans = (j, v) => { let iv = [[Wv(v) + IN, Ev(v) - IN]]; const cut = (a, b) => { iv = iv.flatMap(([p, q]) => b <= p || a >= q ? [[p, q]] : [[p, a], [b, q]].filter(([x, y]) => y - x > .3)); };
    if (v < GB + .2) cut(GC - ghw(v) - .05, GC + ghw(v) + .05); const dr = drumSpan(v); if (dr) cut(dr[0] - .1, dr[1] + .1); return iv; };
  for (let j = 1; j <= 13; j++) { const y0 = LV[j - 1], y1 = LV[j];
    for (const [a, b] of spans(j, sv(j, 55))) { const e = seg([a, sv(j, a)], [b, sv(j, b)], [0, -1]);
      if (j === 13) { const sA = Math.max(0, 7 - a), sB = Math.min(e.L, 91 - a); tq(wlG, e, sA, sB, 0, y0, y1 + 1.1, 1.5); tq(wlG, e, 0, sA, 0, y0, 55.4, 1.5); tq(wlG, e, sB, e.L, 0, y0, 55.4, 1.5);
        for (const f of [.2, .245, .755, .8]) quad(Gm.win, e.at(sA + (sB - sA) * f - .8, .07), e.at(sA + (sB - sA) * f + .8, .07), y0 + 2.4, y0 + 6.2);
        for (const [ua, ub] of [[a, 7], [91, b]]) { const e2 = seg([ua, 82], [ub, 82], [0, -1]); tq(wlG, e2, 0, e2.L, 0, 54.4, y1 + 1.1, 1.5); }
        for (const uu of [7, 91]) { const e3 = seg([uu, 75.5], [uu, 82], [uu < 50 ? -1 : 1, 0]); tq(wlG, e3, 0, e3.L, 0, 54.4, y1 + 1.1, 1.5); } continue; }
      const n = Math.max(1, Math.round(e.L / 6)), w = e.L / n, top = j === 1 ? 3.5 : y1 - .9;
      for (let i = 0; i < n; i++) { quad(hash(j, i, a) < (j === 1 ? .7 : .4) ? Gm.rgL : Gm.rg, e.at(w * i), e.at(w * (i + 1)), y0, top); if (j === 1 && i) bar(Gm.conc, e, w * i - .3, w * i + .3, .08, 0, top, .2); }
      bar(Gm.conc, e, 0, e.L, .35, top, y1 + .35, .35); } }
  { const east = (a, b) => sideLine(1, a, b).map(p => [p[0] - IN, p[1]]), gL = v => v > GB ? GC : GC - ghw(v), gR = v => v > GB ? GC : GC + ghw(v);
    for (let k = 1; k <= 12; k++) { const vsW = sv(k, 0), vsE = sv(k, 97), vnW = sv(k + 1, 0), vnE = sv(k + 1, 97), pw = 1.5, vsM = sv(k, GC), vnM = sv(k + 1, GC) - pw;
      if (vsM < GB) { cap([[Wv(vsW) + IN, vsW], [gL(vsM), vsM], [gL(vnM), vnM], [Wv(vnW - pw) + IN, vnW - pw]], LV[k], M.soil); cap([[gR(vsM), vsM], ...east(vsE, vnE - pw), [gR(vnM), vnM]], LV[k], M.soil); }
      else cap([[Wv(vsW) + IN, vsW], ...east(vsE, vnE - pw), [Wv(vnW - pw) + IN, vnW - pw]], LV[k], M.soil);
      if (vnM + pw < GB + .3) { cap([[Wv(vnW - pw) + IN, vnW - pw], [gL(vnM), vnM], [gL(vnM + pw), vnM + pw], [Wv(vnW) + IN, vnW]], LV[k], M.path); cap([[gR(vnM), vnM], ...east(vnE - pw, vnE), [gR(vnM + pw), vnM + pw]], LV[k], M.path); }
      else cap([[Wv(vnW - pw) + IN, vnW - pw], ...east(vnE - pw, vnE), [Wv(vnW) + IN, vnW]], LV[k], M.path); }
    cap([[7, 75.5], [91, 75.5], [91, 82], ...east(82, VF), [Wv(VF) + IN, VF], [Wv(82) + IN, 82], [7, 82]], 60.8, M.roof);
    cap([[Wv(75.5) + IN, 75.5], [7, 75.5], [7, 82], [Wv(82) + IN, 82]], 54.4, M.roof); cap([[91, 75.5], ...east(75.5, 82), [91, 82]], 54.4, M.roof); }
  // 옥상 설비
  for (const [u, v, a, b, h] of [[17, 80, 4, 4, 1.4], [32, 80, 7, 4, 1.4], [49, 89, 13, 5.5, 1.8], [65, 80, 7, 4, 1.4], [80, 80, 4.5, 4, 1.4]]) { const w = w2(u, v); Gm.cor.box(w[0], w[1], G + 60.8, G + 60.8 + h, U, a, b); }

  // ── 석재 문(공원 쪽 정면 한가운데): 사다리꼴 쐐기 + 삼각 개구부 ──
  { const PS = 1.5, AP = 14.6, BH = 5.9, TD = 13, f3 = (x, y) => P3(GC + x, GF, y), ft = (x, y) => [x / PS, y / PS], hF = ghw(GF), hM = ghw(7.5), hB = ghw(GB);
    gtG.quad(f3(-hF, 0), f3(-BH, 0), f3(0, AP), f3(-hF, 21), ft(-hF, 0), ft(-BH, 0), ft(0, AP), ft(-hF, 21));
    gtG.quad(f3(BH, 0), f3(hF, 0), f3(hF, 21), f3(0, AP), ft(BH, 0), ft(hF, 0), ft(hF, 21), ft(0, AP)); gtG.tri(f3(-hF, 21), f3(0, AP), f3(hF, 21), ft(-hF, 21), ft(0, AP), ft(hF, 21));
    for (const s of [-1, 1]) { const d1 = Math.hypot(hF - hM, 7.5 - GF), d2 = d1 + Math.hypot(hM - hB, GB - 7.5);
      gtG.quad(P3(GC + s * hF, GF, 0), P3(GC + s * hM, 7.5, 0), P3(GC + s * hM, 7.5, 16.6), P3(GC + s * hF, GF, 21), [0, 0], [d1 / PS, 0], [d1 / PS, 16.6 / PS], [0, 21 / PS]);
      gtG.quad(P3(GC + s * hM, 7.5, 0), P3(GC + s * hB, GB, 0), P3(GC + s * hB, GB, 16.6), P3(GC + s * hM, 7.5, 16.6), [d1 / PS, 0], [d2 / PS, 0], [d2 / PS, 16.6 / PS], [d1 / PS, 16.6 / PS]);
      gtG.quad(P3(GC + s * BH, GF, 0), P3(GC + s * BH, GF + .9, 0), P3(GC, GF + .9, AP), P3(GC, GF, AP), [0, 0], [.6, 0], [.6, 10], [0, 10]); quad4(Gm.tun, [GC + s * BH, GF + .9, 0], [GC + s * BH, TD, 0], [GC, TD, AP], [GC, GF + .9, AP]); }
    gtG.quad(P3(GC - hF, GF, 21), P3(GC + hF, GF, 21), P3(GC + hM, 7.5, 16.6), P3(GC - hM, 7.5, 16.6), ft(-hF, 0), ft(hF, 0), ft(hM, 9.2), ft(-hM, 9.2));
    gtG.quad(P3(GC - hM, 7.5, 16.6), P3(GC + hM, 7.5, 16.6), P3(GC + hB, GB, 16.6), P3(GC - hB, GB, 16.6), ft(-hM, 9.2), ft(hM, 9.2), ft(hB, 22.7), ft(-hB, 22.7));
    gtG.quad(P3(GC - hB, GB, 0), P3(GC + hB, GB, 0), P3(GC + hB, GB, 16.6), P3(GC - hB, GB, 16.6), ft(-hB, 0), ft(hB, 0), ft(hB, 16.6), ft(-hB, 16.6));
    Gm.tunE.quad(P3(GC - BH, TD, 0), P3(GC + BH, TD, 0), P3(GC, TD, AP), P3(GC, TD, AP));
    // 문 앞 화강석 기둥(사진: 개구부 양옆 2개씩) + 정면 좌우
    for (const [u, v] of [[GC - 7.6, -6.5], [GC - 3.3, -6.5], [GC + 3.3, -6.5], [GC + 7.6, -6.5], [22, -5], [36, -5], [80, -5], [94, -5]]) { const w = w2(u, v); Gm.pil.box(w[0], w[1], G, G + 6.1, U, .45, .45); Gm.pil.box(w[0], w[1], G + 6.1, G + 6.5, U, .6, .6); } }

  // ── 유리 반원통 아트리움 ──
  { const NS = 26, pts = []; for (let i = 0; i <= NS; i++) { const th = -Math.PI / 2 + Math.PI * i / NS; pts.push([DC[0] + DR * (Math.cos(th) * Dn[0] + Math.sin(th) * Dd[0]), DC[1] + DR * (Math.cos(th) * Dn[1] + Math.sin(th) * Dd[1])]); }
    const rings = []; for (let y = DY0 + 2.05; y < DY1 - .5; y += 2.05) rings.push(y);
    const face = (a, b, out, ia) => { const e = seg(a, b, out), n = Math.max(1, Math.round(e.L / 2.3)), w = e.L / n; for (let i = 0; i < n; i++) { quad(hash(ia, i, 7) < .3 ? Gm.dgL : Gm.dg, e.at(w * i), e.at(w * (i + 1)), DY0, DY1); const p = w2(...e.at(w * i, .03)); Gm.fr.box(p[0], p[1], G + DY0, G + DY1 + .5, e.ax, .06, .08); }
      for (const y of rings) bar(Gm.fr, e, 0, e.L, .03, y - .05, y + .05, .06); bar(Gm.fr, e, 0, e.L, .05, DY1, DY1 + .55, .12); };
    for (let i = 0; i < NS; i++) face(pts[i], pts[i + 1], [(pts[i][0] + pts[i + 1][0]) / 2 - DC[0], (pts[i][1] + pts[i + 1][1]) / 2 - DC[1]], i);
    face(pts[NS], pts[0], [1, .2], 99); cap(pts, DY1 + .05, M.dg);
    for (let i = 2; i < NS; i += 3) { const m = [(pts[i][0] + DC[0]) / 2, (pts[i][1] + DC[1]) / 2], e = seg(DC, pts[i], [0, 1]), w = w2(...m); Gm.fr.box(w[0], w[1], G + DY1 + .05, G + DY1 + .3, e.ax, e.L / 2, .07); } }

  // ── 계단: 아트리움 좌우 두 줄, 단마다 방향을 바꿔 오름 ──
  const stairZones = [];
  for (const uc0 of [29, 87]) for (let k = 0; k <= 12; k++) { const uc = k === 12 ? Math.min(uc0, 82) : uc0, y0 = LV[k], y1 = LV[k + 1], run = (y1 - y0) / .6, dir = k % 2 ? -1 : 1, v = (k === 0 ? 0 : sv(k + 1, uc)) - 1.25, ua = uc - dir * run / 2, ub = uc + dir * run / 2;
    const a = P3(ua, v, y0), b = P3(ub, v, y1), ax = [U[0] * dir, U[1] * dir]; Gm.conc.prism([a[0], a[1] - .1, a[2]], [b[0], b[1] - .1, b[2]], ax, .45, .75);
    for (const sd of [-.75, .75]) for (const h of [.55, 1.05]) { const p = P3(ua, v + sd, y0 + h), q = P3(ub, v + sd, y1 + h); Gm.fr.prism(p, q, ax, .05, .03); }
    for (const sd of [-.75, .75]) for (let t = 0; t <= 1.001; t += 1 / Math.max(2, Math.round(run / 1.6))) { const w = w2(ua + (ub - ua) * t, v + sd), yy = y0 + (y1 - y0) * t; Gm.fr.box(w[0], w[1], G + yy, G + yy + 1.05, U, .03, .03); }
    stairZones.push([Math.min(ua, ub) - .8, Math.max(ua, ub) + .8, v - 1.2, v + 1.4, k]); }

  // ── 정면 동쪽 연못(사진: 남동 모서리 식당 앞 수반과 돌) ──
  { const e = seg([86, -5.6], [111, -5.6], [0, -1]); const w = w2(98.5, -3.6); Gm.water.box(w[0], w[1], G + .1, G + .22, U, 12.5, 2.0); bar(Gm.conc, e, 0, e.L, 0, 0, .38, .18); bar(Gm.conc, seg([86, -1.4], [111, -1.4], [0, 1]), 0, 25, 0, 0, .38, .18);
    const R = rng(77); for (let i = 0; i < 7; i++) { const p = w2(88 + i * 3.3 + R() * 1.4, -4.6 + R() * 2); Gm.pil.box(p[0], p[1], G + .1, G + .55 + R() * .5, [Math.cos(i), Math.sin(i)], .5 + R() * .4, .4 + R() * .3); } }

  // ── 식재: 단마다 넓게 덮는 수관 + 그 위 덤불 + 앞턱을 넘는 덤불 띠 + 키 큰 나무 (사진: 단이 거의 안 보일 만큼 이어진 숲) ──
  { const R = rng(1995), col = new THREE.Color(), cA = new THREE.Color(0x223a1a), cB = new THREE.Color(0x50752f), cC = new THREE.Color(0x7d9a3f), A = [], B = [], C = [];
    const ok = (u, v, k, m) => { if (LV[k] < gtop(v) + 1 && v < GB + m && Math.abs(u - GC) < ghw(Math.max(GF, v)) + m) return false; if (inDrum(u, v, m + .6)) return false; for (const z of stairZones) if (z[4] === k && u > z[0] && u < z[1] && v > z[2] && v < z[3]) return false; return u > Wv(v) + IN + .3 && u < Ev(v) - IN - .3; };
    const tone = (u, v, k) => .5 + .34 * Math.sin(u * .19 + k * 1.3) * Math.cos(v * .27 - u * .06) + .16 * Math.sin(u * .53 + v * .41);
    const put = (L, u, v, y, r, sy, k, jt) => { const w = w2(u, v), t = Math.min(1, Math.max(0, tone(u, v, k) + (R() - .5) * jt)); col.copy(cA).lerp(cB, t); if (R() < .07) col.lerp(cC, .7); L.push([w[0], G + y, w[1], r * (.85 + R() * .3), r * sy, r * (.85 + R() * .3), R() * 6.28, col.getHex()]); };
    for (let k = 1; k <= 12; k++) { const y = LV[k], uE = Ev(sv(k, 97)) - IN, big = k <= 3 ? 1.2 : 1;
      for (let u = 1.3 + R() * .6; u < uE; u += 1.2 + R() * .6) { const v = sv(k, u); if (!ok(u, v + .4, k, .4)) continue; put(k <= 4 ? B : C, u, v - .12, y + .35, 1.05 + R() * .5, .75, k, .4); if (R() < .35) put(B, u + R() - .5, v - .6, y - .55 - R() * .7, .6 + R() * .28, 1.7, k, .4); }
      for (let u = 1.8; u < uE; u += 2.9) for (let v = sv(k, u) + 1.3; v < sv(k + 1, u) - 1.5; v += 2.5) { const uu = u + (R() - .5) * 1.4, vv = v + (R() - .5) * 1.0; if (!ok(uu, vv, k, 1.4)) continue; const r = (2.0 + R() * .8) * big, syy = .5 + R() * .2; put(R() < .5 ? A : B, uu, vv, y + .9 + r * syy * .35 + R() * .5, r, syy, k, .25); }
      for (let u = 1.4; u < uE; u += 1.7) for (let v = sv(k, u) + .8; v < sv(k + 1, u) - 1.7; v += 1.6) { const uu = u + (R() - .5) * 1.5, vv = v + (R() - .5) * 1.3; if (!ok(uu, vv, k, .9)) continue; put(C, uu, vv, y + 1.5 + R() * 1.5 * big, .9 + R() * .65, .7 + R() * .35, k, .5); }
      for (let u = 3 + R() * 4; u < uE - 2; u += 4.5 + R() * 4.5) { const v = sv(k, u) + 1.4 + R() * Math.max(.5, sv(k + 1, u) - sv(k, u) - 4.2); if (!ok(u, v, k, 1.6)) continue; const r = (2.1 + R() * 1.2) * big, h = (3.4 + R() * 2.6) * big;
        put(A, u, v, y + h, r, .8, k, .3); put(B, u + (R() - .5) * 2.4, v + (R() - .5) * 1.5, y + h - .9 - R(), r * .8, .8, k, .3); if (R() < .5) put(B, u + (R() - .5) * 2.8, v + (R() - .5) * 1.6, y + h + .6, r * .6, .85, k, .3); } }
    const jit = (det, seed, amt) => { const g = new THREE.IcosahedronGeometry(1, det), p = g.attributes.position, Rj = rng(seed), mp = new Map(); for (let i = 0; i < p.count; i++) { const key = [p.getX(i), p.getY(i), p.getZ(i)].map(x => x.toFixed(3)).join(); if (!mp.has(key)) mp.set(key, 1 + (Rj() - .5) * amt); const f = mp.get(key); p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f); } g.computeVertexNormals(); return g; };
    const lm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .95, flatShading: true }), m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), e3 = new THREE.Euler(), p3 = new THREE.Vector3(), s3 = new THREE.Vector3();
    for (const [L, geo] of [[A, jit(1, 3, .36)], [B, jit(1, 8, .44)], [C, jit(0, 5, .34)]]) { if (!L.length) continue; const im = new THREE.InstancedMesh(geo, lm, L.length);
      L.forEach((t, i) => { m4.compose(p3.set(t[0], t[1], t[2]), q4.setFromEuler(e3.set(0, t[6], 0)), s3.set(t[3], t[4], t[5])); im.setMatrixAt(i, m4); im.setColorAt(i, col.set(t[7])); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; im.castShadow = im.receiveShadow = true; im.frustumCulled = false; grp.add(im); } }

  for (const k in Gm) { const m = Gm[k].mesh(M[k]); if (m) grp.add(m); }
  stG.mesh(std(0xffffff, .8, { map: panelTex('#d9d6cd', 'rgba(120,118,110,.55)', 4) })); gtG.mesh(std(0xffffff, .78, { map: panelTex('#878a8b', 'rgba(55,57,58,.6)', 9) })); wlG.mesh(std(0xffffff, .85, { map: panelTex('#cfd0cd', 'rgba(110,112,112,.5)', 6) }));
  // 충돌: 건물 외곽(석재 문 포함)
  { const P = [[Wv(0), 0], [GC - ghw(GF), 0], [GC - ghw(GF), GF], [GC + ghw(GF), GF], [GC + ghw(GF), 0], ...sideLine(1, 0, VT), [Wv(VT), VT]].map(p => w2(p[0], p[1]));
    const c = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ visible: false })); c.position.y = G; grp.add(c); try { c.geometry.computeBoundsTree(); } catch (e) {} colliders.push(c); }
}
// ONE FUKUOKA BLDG.(2025 준공, PLATEAU 미수록) — 직접 모델링: 포디움 + 셋백 타워 + 크라운, 수평 루버 파사드, 옥상 녹화, 사인
let oneGroup = null;
function buildOneFukuoka() {
  const P0 = geo(33.590795, 130.399842);
  // 실제 블록(도로로 둘러싸인 영역)을 1.5m 격자로 flood fill → 볼록 다각형 → 보도 4m 인셋
  // (축 정렬 박스는 대각선 도로(와타나베도리)를 침범하므로 사용하지 않음)
  const CS = 1.5, RN = 34, isRoad = (x, z) => (lmAt(x, z) & 2) !== 0;
  const key = (i, k) => (i + RN) * 1000 + (k + RN), seen = new Set([key(0, 0)]), q = [[0, 0]], pts = [];
  while (q.length) { const [i, k] = q.pop(); pts.push([P0.x + i * CS, P0.z + k * CS]);
    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = k + dk; if (Math.abs(a) > RN || Math.abs(b) > RN) continue; const kk = key(a, b); if (seen.has(kk)) continue; seen.add(kk);
      if (!isRoad(P0.x + a * CS, P0.z + b * CS)) q.push([a, b]); } }
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const area = (P) => { let A = 0; for (let n = 0; n < P.length; n++) { const a = P[n], b = P[(n + 1) % P.length]; A += a[0] * b[1] - b[0] * a[1]; } return Math.abs(A / 2); };
  const hull = (P) => { P = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const lo = [], up = [];
    for (const p of P) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let n = P.length - 1; n >= 0; n--) { const p = P[n]; while (up.length > 1 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop(); return lo.concat(up); }; // CCW
  const simplify = (P, maxV) => { P = P.slice(); while (P.length > maxV) { let best = -1, bA = 1e9; for (let n = 0; n < P.length; n++) { const a = P[(n + P.length - 1) % P.length], b = P[n], c = P[(n + 1) % P.length]; const A = Math.abs(cross(a, b, c)); if (A < bA) { bA = A; best = n; } } P.splice(best, 1); } return P; };
  const inset = (P, d) => { // 볼록 CCW 다각형의 각 변을 안쪽으로 d만큼 평행이동 후 교점
    const L = P.map((a, n) => { const b = P[(n + 1) % P.length]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); const nx = -dz / l, nz = dx / l; return [a[0] + nx * d, a[1] + nz * d, dx / l, dz / l]; });
    const out = []; for (let n = 0; n < L.length; n++) { const A = L[(n + L.length - 1) % L.length], B = L[n]; const den = A[2] * B[3] - A[3] * B[2]; if (Math.abs(den) < 1e-6) { out.push([B[0], B[1]]); continue; }
      const t = ((B[0] - A[0]) * B[3] - (B[1] - A[1]) * B[2]) / den; out.push([A[0] + A[2] * t, A[1] + A[3] * t]); } return out; };
  let poly = simplify(hull(pts), 8), sw = 3.2, roadHits = 0;
  const countRoad = (P) => { let n = 0; const xs = P.map(p => p[0]), zs = P.map(p => p[1]); for (let x = Math.min(...xs); x <= Math.max(...xs); x += 1) for (let z = Math.min(...zs); z <= Math.max(...zs); z += 1) {
      let inside = true; for (let m = 0; m < P.length; m++) if (cross(P[m], P[(m + 1) % P.length], [x, z]) < 0) { inside = false; break; } if (inside && isRoad(x, z)) n++; } return n; };
  let fp = inset(poly, sw); while ((roadHits = countRoad(fp)) > 0 && sw < 10) { sw += .8; fp = inset(poly, sw); }
  poly = fp;
  // 최소 크기 보장(데이터 오류 대비)
  if (area(poly) < 900) { const h = 16; poly = [[P0.x - h, P0.z - h], [P0.x + h, P0.z - h], [P0.x + h, P0.z + h], [P0.x - h, P0.z + h]]; }
  const edges = (P) => P.map((a, n) => { const b = P[(n + 1) % P.length]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz); return { a, b, l, tx: dx / l, tz: dz / l, nx: dz / l, nz: -dx / l }; }); // CCW → 바깥 법선
  // 파사드 텍스처: 층고 4.5m, 수평 흰 루버 + 짙은 유리 + 가는 세로 멀리언
  const mkTex = (night) => { const c = document.createElement('canvas'); c.width = 512; c.height = 512; const g = c.getContext('2d');
    for (let f = 0; f < 4; f++) { const y0 = f * 128;
      const gg = g.createLinearGradient(0, y0, 0, y0 + 128); gg.addColorStop(0, night ? '#2a2f36' : '#25313d'); gg.addColorStop(1, night ? '#1a1d22' : '#3d5163'); g.fillStyle = gg; g.fillRect(0, y0, 512, 128);
      if (night) for (let i = 0; i < 8; i++) { if ((f * 7 + i * 3) % 5 < 3) { g.fillStyle = 'rgba(255,236,200,.85)'; g.fillRect(i * 64 + 3, y0 + 30, 58, 80); } }
      g.fillStyle = night ? '#9aa0a6' : '#eef0f0'; g.fillRect(0, y0, 512, 26); g.fillStyle = night ? '#6c7176' : '#cfd3d5'; g.fillRect(0, y0 + 22, 512, 4);
      for (let k = 0; k < 3; k++) { g.fillStyle = night ? '#4a4e52' : '#dfe2e3'; g.fillRect(0, y0 + 50 + k * 22, 512, 3); }
      for (let i = 0; i <= 16; i++) { g.fillStyle = '#15191d'; g.fillRect(i * 32 - 1, y0 + 26, 2, 102); } }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const mat = new THREE.MeshStandardMaterial({ map: mkTex(false), emissiveMap: mkTex(true), emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1 : 0, roughness: .3, metalness: .35, envMapIntensity: 1.1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x9a9c9c, roughness: .9 });
  const P = [], U = [], N = [], R = [];
  const prism = (poly2, y0, y1) => { let u = 0;
    for (const e of edges(poly2)) { const [ax, az] = e.a, [bx, bz] = e.b;
      const v = [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], uv = [[u / 8, y0 / 18], [(u + e.l) / 8, y0 / 18], [(u + e.l) / 8, y1 / 18], [u / 8, y1 / 18]];
      for (const k of [0, 1, 2, 0, 2, 3]) { P.push(...v[k]); U.push(...uv[k]); N.push(e.nx, 0, e.nz); } u += e.l; }
    for (let n = 1; n < poly2.length - 1; n++) for (const p of [poly2[0], poly2[n + 1], poly2[n]]) R.push(p[0], y1, p[1]);
  };
  const tower = inset(poly, 6), crown = inset(poly, 10);
  prism(poly, 0, 31.5);       // 포디움(상업)
  prism(tower, 31.5, 90);     // 오피스 타워
  prism(crown, 90, 97.2);     // 호텔 크라운
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  const gr = new THREE.BufferGeometry(); gr.setAttribute('position', new THREE.Float32BufferAttribute(R, 3)); gr.computeVertexNormals();
  oneGroup = new THREE.Group(); oneGroup.name = 'ONE';
  const m1 = new THREE.Mesh(g, mat); m1.castShadow = m1.receiveShadow = true; m1.material.side = THREE.DoubleSide; oneGroup.add(m1);
  const m2 = new THREE.Mesh(gr, roofMat); m2.material.side = THREE.DoubleSide; m2.receiveShadow = true; oneGroup.add(m2);
  const along = (e, s, y, o, geo2, m) => { const b = new THREE.Mesh(geo2, m); b.position.set(e.a[0] + e.tx * s + e.nx * o, y, e.a[1] + e.tz * s + e.nz * o); b.rotation.y = Math.atan2(e.nx, e.nz); return b; };
  // 포디움 옥상 가장자리 녹화 + 1층 유리 캐노피
  const green = new THREE.MeshStandardMaterial({ color: 0x3f6b2f, roughness: 1 });
  const can = new THREE.MeshStandardMaterial({ color: 0xdfe4e8, roughness: .2, metalness: .6 });
  for (const e of edges(poly)) { if (e.l < 3) continue;
    oneGroup.add(along(e, e.l / 2, 31.5 + .55, -1.7, new THREE.BoxGeometry(Math.max(1, e.l - 4), 1.1, 1.8), green));
    const cn = along(e, e.l / 2, 4.6, 1.2, new THREE.BoxGeometry(e.l, .25, 2.4), can); cn.castShadow = true; oneGroup.add(cn); }
  // 타워 세로 흰 핀(1.8m 간격) — 실제 ONE의 수직 루버 리듬
  { const sp = 1.8, fh = 90 - 31.5, list = [];
    for (const e of edges(tower)) for (let s = sp / 2; s < e.l; s += sp) list.push([e, s]);
    const fin = new THREE.InstancedMesh(new THREE.BoxGeometry(.22, fh, .7), new THREE.MeshStandardMaterial({ color: 0xf2f3f1, roughness: .55, metalness: .1 }), list.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    list.forEach(([e, s], n) => { Q.setFromAxisAngle(up, Math.atan2(e.nx, e.nz)); M.compose(new THREE.Vector3(e.a[0] + e.tx * s + e.nx * .35, 31.5 + fh / 2, e.a[1] + e.tz * s + e.nz * .35), Q, S); fin.setMatrixAt(n, M); });
    fin.castShadow = true; oneGroup.add(fin); }
  // 사인 "ONE FUKUOKA BLDG." — 크라운(90~97m) 둘레, 어두운 띠 위 흰 글씨(핀에 묻히지 않게)
  const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 128; const sg = sc.getContext('2d'); sg.fillStyle = '#1c1f22'; sg.fillRect(0, 0, 1024, 128); sg.fillStyle = '#ffffff'; sg.font = '700 80px Archivo, Helvetica, Arial, sans-serif'; sg.textAlign = 'center'; sg.textBaseline = 'middle'; sg.fillText('ONE FUKUOKA BLDG.', 512, 66);
  const st = new THREE.CanvasTexture(sc); st.colorSpace = THREE.SRGBColorSpace; st.anisotropy = 8;
  const sm = new THREE.MeshStandardMaterial({ map: st, emissiveMap: st, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : .1, roughness: .6 }); (world.signMats = world.signMats || []).push(sm);
  for (const e of edges(crown).sort((a, b) => b.l - a.l).slice(0, 4)) { const w = Math.min(e.l * .85, 36); oneGroup.add(along(e, e.l / 2, 93.6, .12, new THREE.PlaneGeometry(w, w / 8), sm)); }
  scene.add(oneGroup);
  world.oneMat = mat;
  const addCol = () => { try { if (!tileGroups.includes(oneGroup)) tileGroups.push(oneGroup); } catch (e) { setTimeout(addCol, 1500); } }; addCol(); // 충돌
  console.log('ONE FUKUOKA', poly.length, 'verts', area(poly).toFixed(0), 'm2', 'roadHits', roadHits);
}
function buildHakataStation() {
  // JR 하카타시티 서쪽(하카타구치) 파사드 — 실측: z -255~-55에서 x -1215→-1224, 높이 55.6m. s=0 남단 → s=L 북단.
  // 사진(정면·야간·광장 부감·입구 근접) 기준 배치(북→남 비율 f): 시계 유리 블록 f .22–.31(시계 약 30m 높이), 그 위 지붕선 아래 흰 「博多駅」,
  // JR HAKATA CITY 로고 f .36, 중앙 검은 수직 핀 f .51(지붕 위까지), 다이아 격자 유리 f .53–.68, 阪急 f .78, HANDS f .07,
  // 얇은 흰 평판 처마, 광장 대지붕: 물결형 유리 격자 셸 + 나무 모양으로 갈라지는 흰 기둥 4개, 2층 입구의 곡면 「JR HAKATA CITY」 띠.
  const zA = -256, zB = -54, xA = -1215 + .05 * 16 + .45, xB = -1215 - .05 * 186 + .45, H = 55.6;
  const ux = (xB - xA), uz = (zB - zA), L = Math.hypot(ux, uz); const tx = ux / L, tz = uz / L; const nx = tz, nz = -tx;
  const nrm = nx < 0 ? -1 : 1; const NX = nx * nrm, NZ = nz * nrm;
  const at = (s, y, o = 0) => new THREE.Vector3(xA + tx * s + NX * o, y, zA + tz * s + NZ * o);
  const sf = f => L * (1 - f); // 북쪽 기준 비율 → s
  const ROT = Math.atan2(NX, NZ);
  const gS0 = sf(.31), gS1 = sf(.22), GC = (gS0 + gS1) / 2, GW = gS1 - gS0; // 시계 유리 블록
  const grp = new THREE.Group(); grp.name = 'HAKATA';
  const plane = (w, h, mat, s, y, o = .3) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.copy(at(s, y, o)); m.rotation.y = ROT; grp.add(m); return m; };
  const mkWall = (night) => { const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d'); const sy = 512 / H;
    g.fillStyle = night ? '#141a22' : '#3a3f45'; g.fillRect(0, 0, 1024, 512);
    for (let f = 0; f < 11; f++) { const y1 = 512 - (f * 4.6 + 8.5) * sy; g.fillStyle = night ? (f % 3 ? 'rgba(255,226,180,.55)' : 'rgba(255,236,200,.75)') : 'rgba(150,175,195,.35)'; g.fillRect(0, y1 - 3.2 * sy, 1024, 3.2 * sy); g.fillStyle = night ? '#232830' : '#55595e'; g.fillRect(0, y1, 1024, .7 * sy); }
    g.fillStyle = night ? 'rgba(255,230,190,.9)' : '#2b3036'; g.fillRect(0, 512 - 7 * sy, 1024, 7 * sy);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const wallMat = new THREE.MeshStandardMaterial({ map: mkWall(false), emissiveMap: mkWall(true), emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1 : 0, roughness: .5, metalness: .3 });
  const mkGlass = (night, diamond) => { const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d'); const gg = g.createLinearGradient(0, 0, 0, 512); gg.addColorStop(0, night ? '#1d3550' : '#86b2d6'); gg.addColorStop(1, night ? '#2c4f6e' : '#4f7fa6'); g.fillStyle = gg; g.fillRect(0, 0, 256, 512);
    if (night) { g.fillStyle = 'rgba(255,236,200,.45)'; g.fillRect(0, 0, 256, 512); }
    g.strokeStyle = night ? '#4c6276' : '#d4e2ec'; g.lineWidth = 3;
    if (diamond) { for (let k = -512; k < 768; k += 48) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 512, 512); g.stroke(); g.beginPath(); g.moveTo(k + 512, 0); g.lineTo(k, 512); g.stroke(); } }
    else { for (let x = 0; x <= 256; x += 21) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); } for (let y = 0; y <= 512; y += 26) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); } }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const glassMat = new THREE.MeshStandardMaterial({ map: mkGlass(false), emissiveMap: mkGlass(true), emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1 : 0, roughness: .12, metalness: .5 });
  const diaMat = new THREE.MeshStandardMaterial({ map: mkGlass(false, true), emissiveMap: mkGlass(true, true), emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1 : 0, roughness: .12, metalness: .5 });
  // 벽 + 시계 유리 블록
  // 상부 파사드는 13m부터(그 아래는 OSM 2층 데크 way 737007365가 지나는 8.5m 깊이의 필로티)
  const YB = 13;
  plane(gS0, H - YB, wallMat, gS0 / 2, YB + (H - YB) / 2); plane(L - gS1, H - YB, wallMat, (gS1 + L) / 2, YB + (H - YB) / 2); plane(GW, H - YB, glassMat, GC, YB + (H - YB) / 2, .5);
  // 다이아 격자 유리 (중앙 남쪽, 대지붕 위)
  const dS0 = sf(.68), dS1 = sf(.53); plane(dS1 - dS0, 15, diaMat, (dS0 + dS1) / 2, 27, .9);
  // 세로 루버 (시계 블록·다이아 유리 제외)
  { const pos = []; for (let s = .8; s < L; s += 1.6) { if ((s > gS0 - .4 && s < gS1 + .4)) continue; pos.push(s); }
    const fin = new THREE.InstancedMesh(new THREE.BoxGeometry(.22, H - YB, .9), new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: .35, metalness: .7 }), pos.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ROT), S = new THREE.Vector3(1, 1, 1);
    pos.forEach((s, i) => { const inDia = s > dS0 && s < dS1; M.compose(at(s, inDia ? YB + 3.25 : YB + (H - YB) / 2, .75), Q, inDia ? new THREE.Vector3(1, 6.5 / (H - YB), 1) : S); fin.setMatrixAt(i, M); }); fin.castShadow = true; grp.add(fin);
    // 다이아 유리 위쪽 루버
    const top = new THREE.InstancedMesh(new THREE.BoxGeometry(.22, H - 34.5, .9), fin.material, pos.length); let k = 0;
    pos.forEach(s => { if (s > dS0 && s < dS1) { M.compose(at(s, 34.5 + (H - 34.5) / 2, .75), Q, S); top.setMatrixAt(k++, M); } }); top.count = k; grp.add(top); }
  // 중앙 검은 수직 핀 (지면~지붕 위)
  { const m = new THREE.Mesh(new THREE.BoxGeometry(1.8, H + 5, 1.8), new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: .4, metalness: .6 })); m.position.copy(at(sf(.51), (H + 5) / 2, 1.4)); m.rotation.y = ROT; m.castShadow = true; grp.add(m); }
  // 얇은 흰 평판 처마 (정면 전체, 약 6m 돌출)
  { const m = new THREE.Mesh(new THREE.BoxGeometry(L + 8, .7, 7), new THREE.MeshStandardMaterial({ color: 0xeef0f1, roughness: .35, metalness: .3 })); m.position.copy(at(L / 2, H + .35, 2.6)); m.rotation.y = ROT; m.castShadow = true; grp.add(m); }
  // 필로티 + 2층 보행 데크 (사진: 돌 마감 기둥, 붉은 루버 천장, 유리 난간 / OSM: 정면선 안쪽 약 8.5m 폭)
  { const DW = 8.5;
    const shopC = (night) => { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d'); g.fillStyle = night ? '#2a2620' : '#3a3d40'; g.fillRect(0, 0, 1024, 256);
      for (let k = 0; k < 2; k++) { const y0 = k ? 18 : 148, h = 92; for (let x = 0; x < 1024; x += 64) { g.fillStyle = night ? 'rgba(255,226,170,.9)' : 'rgba(170,190,200,.55)'; g.fillRect(x + 4, y0, 56, h); } }
      g.fillStyle = night ? '#1a1814' : '#8d9093'; g.fillRect(0, 120, 1024, 20); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(L / 16, 1); return t; };
    const shopM = new THREE.MeshStandardMaterial({ map: shopC(false), emissiveMap: shopC(true), emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1 : 0, roughness: .3, metalness: .3 }); world.hakShop = shopM;
    plane(L, YB, shopM, L / 2, YB / 2, -DW);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(L, .6, DW), new THREE.MeshStandardMaterial({ color: 0xbfc2c4, roughness: .7 })); slab.position.copy(at(L / 2, 7.5, -DW / 2)); slab.rotation.y = ROT; slab.receiveShadow = true; grp.add(slab);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(L, 1.1, .06), new THREE.MeshStandardMaterial({ color: 0xcfe2ea, transparent: true, opacity: .35, roughness: .05, metalness: .3 })); rail.position.copy(at(L / 2, 8.35, -.15)); rail.rotation.y = ROT; grp.add(rail);
    const top = new THREE.Mesh(new THREE.BoxGeometry(L, .08, .08), new THREE.MeshStandardMaterial({ color: 0x9aa0a4, metalness: .7, roughness: .3 })); top.position.copy(at(L / 2, 8.92, -.15)); top.rotation.y = ROT; grp.add(top);
    const ceilC = document.createElement('canvas'); ceilC.width = 256; ceilC.height = 64; { const g = ceilC.getContext('2d'); g.fillStyle = '#6b2a1c'; g.fillRect(0, 0, 256, 64); g.fillStyle = '#a5452c'; for (let x = 0; x < 256; x += 8) g.fillRect(x, 0, 5, 64); }
    const ct = new THREE.CanvasTexture(ceilC); ct.colorSpace = THREE.SRGBColorSpace; ct.wrapS = THREE.RepeatWrapping; ct.repeat.set(L / 4, 1);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(L, DW), new THREE.MeshStandardMaterial({ map: ct, roughness: .6, side: THREE.DoubleSide })); ceil.position.copy(at(L / 2, YB - .05, -DW / 2)); ceil.rotation.set(Math.PI / 2, 0, 0); ceil.rotation.y = 0; { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ROT, 0)); const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)); ceil.quaternion.copy(q.multiply(q2)); } grp.add(ceil);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(L, .9, .4), new THREE.MeshStandardMaterial({ color: 0xe6e8e9, roughness: .4 })); edge.position.copy(at(L / 2, YB + .1, .1)); edge.rotation.y = ROT; grp.add(edge);
    const colG = new THREE.CylinderGeometry(.42, .42, YB, 12), colM = new THREE.MeshStandardMaterial({ color: 0x9c9a96, roughness: .6 }); const cs = []; for (let s = 4; s < L - 2; s += 9) cs.push(s);
    const cols = new THREE.InstancedMesh(colG, colM, cs.length); const M5 = new THREE.Matrix4(); cs.forEach((s, i) => { const p = at(s, YB / 2, -.6); M5.makeTranslation(p.x, p.y, p.z); cols.setMatrixAt(i, M5); addCollider(p.x, p.z, .6); }); cols.castShadow = true; grp.add(cols);
    // 북단 데크 → 광장 북측을 따라 버스터미널로 이어지는 보행교 (OSM ways 825789628·210791050·825781608)
    const path = [[-1229.0, -51.9], [-1228.9, -46.7], [-1239.2, -45.8], [-1239.0, -37.3], [-1190.3, -35.2], [-1180.9, -34.9], [-1176.3, -33.2], [-1172.5, -29.5], [-1157.5, -13.5]];
    const dm = new THREE.MeshStandardMaterial({ color: 0xc4c7c9, roughness: .7 }), rm = rail.material; const BW = 5.2;
    for (let i = 0; i < path.length - 1; i++) { const [x1, z1] = path[i], [x2, z2] = path[i + 1]; const len = Math.hypot(x2 - x1, z2 - z1); const ang = Math.atan2(x2 - x1, z2 - z1);
      const mk = (geo, mat, y, off) => { const m = new THREE.Mesh(geo, mat); const nxp = Math.cos(ang), nzp = -Math.sin(ang); m.position.set((x1 + x2) / 2 + nxp * off, y, (z1 + z2) / 2 + nzp * off); m.rotation.y = ang; grp.add(m); return m; };
      mk(new THREE.BoxGeometry(BW, .6, len + .6), dm, 7.5, 0).receiveShadow = true;
      for (const sd of [-1, 1]) mk(new THREE.BoxGeometry(.06, 1.1, len), rm, 8.35, sd * BW / 2);
      for (let t = 0; t < len; t += 12) { const p = new THREE.Vector3(x1 + (x2 - x1) * t / len, 3.6, z1 + (z2 - z1) * t / len); const c = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, 7.2, 10), colM); c.position.copy(p); grp.add(c); addCollider(p.x, p.z, .5); } }
    // 博多駅前 보행자 연결교(とみよ博多駅歩行者連絡橋) 도로 횡단부 — Commons 'Hakata-ekimae Street and Hakata Station Pedestrian Bridge'(2023) 사진:
    // 철골 지붕이 덮인 다리 + 회색 둥근 측면 띠, 양끝은 지붕 덮인 계단. OSM: 끝 노드 엘리베이터(highway=elevator), 계단 ways 210791048·825789624·825781607·825789627, 분기 825789626
    { const roofM = new THREE.MeshStandardMaterial({ color: 0x8b9298, metalness: .55, roughness: .4 }), fasM = new THREE.MeshStandardMaterial({ color: 0xa3aaaf, metalness: .3, roughness: .45 });
      const segAt = (p1, p2, fn) => { const [x1, z1] = p1, [x2, z2] = p2, len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(x2 - x1, z2 - z1); fn((x1 + x2) / 2, (z1 + z2) / 2, len, ang, Math.cos(ang), -Math.sin(ang)); };
      // 횡단 구간: 지붕·기둥·측면 띠 + 엘리베이터까지 연장
      const cross = [[-1176.3, -33.2], [-1172.5, -29.5], [-1157.5, -13.5], [-1154.2, -13.8]];
      for (let i = 0; i < cross.length - 1; i++) segAt(cross[i], cross[i + 1], (cx, cz, len, ang, nxp, nzp) => {
        const add = (geo, mat, y, off) => { const m = new THREE.Mesh(geo, mat); m.position.set(cx + nxp * off, y, cz + nzp * off); m.rotation.y = ang; m.castShadow = true; grp.add(m); return m; };
        if (i === 2) { add(new THREE.BoxGeometry(BW, .6, len + .6), dm, 7.5, 0); for (const sd of [-1, 1]) add(new THREE.BoxGeometry(.06, 1.1, len), rm, 8.35, sd * BW / 2); }
        for (const sd of [-1, 1]) add(new THREE.BoxGeometry(.5, 1.3, len + .5), fasM, 7.0, sd * (BW / 2 + .1));
        add(new THREE.BoxGeometry(BW + 1.4, .22, len + 1), roofM, 11.3, 0);
        for (let t = -len / 2 + 1; t < len / 2; t += 6) for (const sd of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(.18, 3.4, .18), roofM); m.position.set(cx + nxp * sd * (BW / 2 + .15) + Math.sin(ang) * t, 9.5, cz + nzp * sd * (BW / 2 + .15) + Math.cos(ang) * t); grp.add(m); } });
      // 계단: 위 끝(높이 yt) → 아래 끝(yb), 폭 2.6, 철골 경사 지붕
      const stair = (p1, p2, yt, yb, roof = true) => segAt(p1, p2, (cx, cz, len, ang) => {
        const rise = yt - yb, n = Math.max(4, Math.round(rise / .17)), slope = Math.atan2(rise, len), hyp = Math.hypot(len, rise), dx = Math.sin(ang), dz = Math.cos(ang);
        const steps = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, .17, len / n + .02), dm, n), M4 = new THREE.Matrix4(), Q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
        for (let k = 0; k < n; k++) { const t = (k + .5) / n; M4.compose(new THREE.Vector3(p1[0] + dx * len * t, yt - rise * (k + 1) / n + .085, p1[1] + dz * len * t), Q, new THREE.Vector3(1, 1, 1)); steps.setMatrixAt(k, M4); }
        steps.receiveShadow = steps.castShadow = true; grp.add(steps);
        const sl = (geo, mat, y, off) => { const m = new THREE.Mesh(geo, mat); m.position.set(cx + Math.cos(ang) * off, y, cz - Math.sin(ang) * off); m.rotation.set(slope, ang, 0, 'YXZ'); grp.add(m); return m; };
        const ym = (yt + yb) / 2;
        sl(new THREE.BoxGeometry(2.6, .35, hyp), fasM, ym - .25, 0);
        for (const sd of [-1, 1]) { sl(new THREE.BoxGeometry(.25, .9, hyp), fasM, ym + .05, sd * 1.4); sl(new THREE.BoxGeometry(.05, 1.0, hyp), rm, ym + .95, sd * 1.4); }
        if (roof) { sl(new THREE.BoxGeometry(3.6, .18, hyp + .8), roofM, ym + 3.4, 0);
          for (let t = .1; t < 1; t += .3) for (const sd of [-1, 1]) { const y0 = yt - rise * t; const m = new THREE.Mesh(new THREE.BoxGeometry(.16, 3.3, .16), roofM); m.position.set(p1[0] + dx * len * t + Math.cos(ang) * sd * 1.65, y0 + 1.75, p1[1] + dz * len * t - Math.sin(ang) * sd * 1.65); grp.add(m); } } });
      const E = [-1154.2, -13.8];
      stair(E, [-1140.4, -28.3], 7.5, 0); stair(E, [-1168.1, -0.3], 7.5, 0);           // 건너편 보도 양방향
      stair([-1167.6, -27.2], [-1184.2, -9.9], 7.5, 0);                                 // 버스터미널 쪽
      // 남쪽 분기 데크 → 꺾인 계단(층계참)
      segAt([-1176.5, -34.7], [-1176.2, -44.1], (cx, cz, len, ang) => { const m = new THREE.Mesh(new THREE.BoxGeometry(3.2, .6, len + .6), dm); m.position.set(cx, 7.5, cz); m.rotation.y = ang; grp.add(m);
        for (const sd of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(.06, 1.1, len), rm); r.position.set(cx + Math.cos(ang) * sd * 1.6, 8.35, cz - Math.sin(ang) * sd * 1.6); r.rotation.y = ang; grp.add(r); } });
      stair([-1176.2, -44.1], [-1167.9, -46.1], 7.5, 3.6); stair([-1167.9, -46.1], [-1163.7, -52.3], 3.6, 0);
      { const l = new THREE.Mesh(new THREE.BoxGeometry(3, .35, 3), dm); l.position.set(-1167.9, 3.45, -46.1); grp.add(l); }
      // 엘리베이터 탑(유리 + 회색 프레임), 다리 끝 너머
      { const ang = Math.atan2(15, 16), ex = E[0] + Math.sin(ang) * 2.2, ez = E[1] + Math.cos(ang) * 2.2;
        const gl = new THREE.MeshStandardMaterial({ color: 0x9fb6c4, transparent: true, opacity: .55, roughness: .08, metalness: .4 });
        const tw = new THREE.Mesh(new THREE.BoxGeometry(3.4, 12.2, 3.4), gl); tw.position.set(ex, 6.1, ez); tw.rotation.y = ang; grp.add(tw);
        const fr = new THREE.Mesh(new THREE.BoxGeometry(3.6, .6, 3.6), roofM); fr.position.set(ex, 12.4, ez); fr.rotation.y = ang; grp.add(fr);
        for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(.3, 12.2, .3), roofM); p.position.set(ex + (Math.cos(ang) * a + Math.sin(ang) * b) * 1.65, 6.1, ez + (-Math.sin(ang) * a + Math.cos(ang) * b) * 1.65); grp.add(p); }
        const car = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 2.2), new THREE.MeshStandardMaterial({ color: 0xc9ced2, metalness: .5, roughness: .35 })); car.position.set(ex, 1.3, ez); car.rotation.y = ang; grp.add(car); addCollider(ex, ez, 2.2); } }
  }
  // 간판
  const panel = (canvas, w, h, s, y, o = .95, emis = .15, day = null) => { const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.MeshStandardMaterial({ map: day ? (() => { const d = new THREE.CanvasTexture(day); d.colorSpace = THREE.SRGBColorSpace; return d; })() : t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? 1.1 : emis, transparent: true, roughness: .5 }); (world.signMats = world.signMats || []).push(m); return plane(w, h, m, s, y, o); };
  const textCanvas = (txt, font, color, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = color; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, w / 2, h / 2); return c; };
  const L_IMG = world.logoImgs || { brandImg: {}, deptImg: {} };
  // 博多駅 (시계 블록 위, 지붕선 아래 흰 글자)
  panel(textCanvas('博多駅', '700 200px "Hiragino Mincho ProN","Noto Serif JP",serif', '#f4f4f0', 1024, 256), 15, 3.75, GC, 50.5, 1.0, .6);
  // 청동 대형 시계 — 실시간
  { const cc = document.createElement('canvas'); cc.width = cc.height = 512; const ctex = new THREE.CanvasTexture(cc); ctex.colorSpace = THREE.SRGBColorSpace;
    const draw = () => { const g = cc.getContext('2d'), d = new Date(); g.clearRect(0, 0, 512, 512); g.save(); g.translate(256, 256);
      const rg = g.createRadialGradient(0, 0, 200, 0, 0, 252); rg.addColorStop(0, '#8a6a2a'); rg.addColorStop(.5, '#d2a64c'); rg.addColorStop(1, '#6b4e1c'); g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 252, 0, 7); g.fill();
      g.fillStyle = 'rgba(40,52,64,.55)'; g.beginPath(); g.arc(0, 0, 205, 0, 7); g.fill();
      g.strokeStyle = '#d9b25a'; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 170, 0, 7); g.stroke();
      g.fillStyle = '#e8c76a'; g.font = '700 46px "Times New Roman",serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => { const a = i / 12 * Math.PI * 2; g.save(); g.rotate(a); g.translate(0, -212); g.fillText(n, 0, 0); g.restore(); });
      const hand = (a, len, w) => { g.save(); g.rotate(a); g.fillStyle = '#f0d27a'; g.fillRect(-w / 2, -len, w, len + 20); g.restore(); };
      hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12 * Math.PI * 2, 120, 14); hand(d.getMinutes() / 60 * Math.PI * 2, 165, 9); g.fillStyle = '#f0d27a'; g.beginPath(); g.arc(0, 0, 14, 0, 7); g.fill(); g.restore(); ctex.needsUpdate = true; };
    draw(); setInterval(draw, 20000);
    const cm = new THREE.MeshStandardMaterial({ map: ctex, emissiveMap: ctex, emissive: 0xffffff, emissiveIntensity: TIMES[timeIdx].night ? .8 : .08, transparent: true, roughness: .35, metalness: .6 }); (world.signMats = world.signMats || []).push(cm);
    const clk = new THREE.Mesh(new THREE.CircleGeometry(3.6, 64), cm); clk.position.copy(at(sf(.265), 30, 1.0)); clk.rotation.y = ROT; grp.add(clk); }
  // JR HAKATA CITY 로고 (f .36, 약 39m) — JR큐슈 로고 이미지 + 흰 글자
  { const im = L_IMG.deptImg && L_IMG.deptImg.jrq; const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
    if (im) { const sc = Math.min(200 / im.width, 200 / im.height); g.drawImage(im, 110 - im.width * sc / 2, 128 - im.height * sc / 2, im.width * sc, im.height * sc); }
    g.fillStyle = '#f2f4f5'; g.font = '700 118px Archivo, "Helvetica Neue", Arial, sans-serif'; g.textBaseline = 'middle'; g.fillText('HAKATA CITY', 240, 132);
    panel(c, 12, 3, sf(.36), 39, 1.3, .25); }
  // AMU HAKATA (북단 상부) — JR博多シティ 공식 사이트 로고(저장소 사본), 흰색으로
  { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = 1024; c.height = 512; const g = c.getContext('2d'); const sc = Math.min(980 / im.width, 480 / im.height); g.drawImage(im, 512 - im.width * sc / 2, 256 - im.height * sc / 2, im.width * sc, im.height * sc); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 512); panel(c, 9, 4.5, sf(.055), 41, 1.3, .35); }; im.src = 'models/amu_hakata.png?v=1'; }
  // HANDS (북단) — 실제 로고
  { const im = L_IMG.brandImg && L_IMG.brandImg.Q859212; if (im) { const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d'); const sc = Math.min(1000 / im.width, 240 / im.height); g.drawImage(im, 512 - im.width * sc / 2, 128 - im.height * sc / 2, im.width * sc, im.height * sc); panel(c, 10, 2.5, sf(.07), 28, 1.3); } }
  // 阪急 (f .78, 약 39m): 낮에도 흰 글자 (Commons 'Hakata Station Hakata Exit INT the E view from the W side' 2025-01 사진), 밤에는 흰 발광
  { const m = panel(textCanvas('阪急', '700 210px "Hiragino Mincho ProN","Noto Serif JP",serif', '#ffffff', 512, 256), 10, 5, sf(.78), 39, 1.3, .35); if (m && m.material) m.material.userData.dayEI = .35; }
  // 2층 입구 곡면 「JR HAKATA CITY」 띠 (대지붕 아래 북쪽)
  { const cS = 62, W = 26, R = 30, ang = W / R; const c = document.createElement('canvas'); c.width = 2048; c.height = 192; const g = c.getContext('2d'); g.fillStyle = '#d9dcde'; g.fillRect(0, 0, 2048, 192); g.fillStyle = '#3d4044'; g.font = '600 120px "Trajan Pro","Times New Roman",serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('JR HAKATA CITY', 1024, 100);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const geo = new THREE.CylinderGeometry(R, R, 2.4, 48, 1, true, -ang / 2, ang); const band = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, roughness: .5, side: THREE.DoubleSide }));
    const ctr = at(cS, 10.4, 3.5 - R); band.position.copy(ctr); band.rotation.y = ROT; grp.add(band); }
  // 博多口 광장 대지붕: OSM 실측 외곽(building=roof, z -181~-242, 깊이 약 23m) · PLATEAU 높이 22.8m — 물결형 유리 격자 셸 + 나무형 기둥
  { const s0 = 14, s1 = 75, d0 = 1.5, d1 = 23;
    const Y = (s, d) => { const u = (s - s0) / (s1 - s0); let yb = 10 + 8 * Math.pow(u, 1.3); if (u > .88) yb -= 6 * Math.pow((u - .88) / .12, 2); return yb + 4.8 * Math.sin(Math.PI * (d - d0) / (d1 - d0)); };
    const NS = 30, ND = 10, P = [], UV = [], I = [];
    for (let i = 0; i <= NS; i++) for (let j = 0; j <= ND; j++) { const s = s0 + (s1 - s0) * i / NS, d = d0 + (d1 - d0) * j / ND; const p = at(s, Y(s, d), d); P.push(p.x, p.y, p.z); UV.push(i / NS, j / ND); }
    for (let i = 0; i < NS; i++) for (let j = 0; j < ND; j++) { const a = i * (ND + 1) + j, b = a + ND + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2)); sg.setIndex(I); sg.computeVertexNormals();
    grp.add(new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: 0xbfd6e2, transparent: true, opacity: .38, roughness: .08, metalness: .4, side: THREE.DoubleSide, depthWrite: false })));
    // 흰 강재 격자 (s 방향 3m, d 방향 2.3m 간격)
    const wm = new THREE.MeshStandardMaterial({ color: 0xf1f3f4, roughness: .35, metalness: .45 });
    const segs = []; const ds = (s1 - s0) / 22, dd = (d1 - d0) / 10;
    for (let i = 0; i <= 22; i++) for (let j = 0; j < 10; j++) { const s = s0 + i * ds, a = d0 + j * dd; segs.push([at(s, Y(s, a), a), at(s, Y(s, a + dd), a + dd), .14]); }
    for (let j = 0; j <= 10; j++) for (let i = 0; i < 22; i++) { const d = d0 + j * dd, a = s0 + i * ds; segs.push([at(a, Y(a, d), d), at(a + ds, Y(a + ds, d), d), j === 0 || j === 10 ? .32 : .11]); }
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 6); const ribs = new THREE.InstancedMesh(cyl, wm, segs.length); const M4 = new THREE.Matrix4(), Q4 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    segs.forEach(([a, b, r], k) => { const dir = b.clone().sub(a); const len = dir.length(); Q4.setFromUnitVectors(up, dir.normalize()); M4.compose(a.clone().add(b).multiplyScalar(.5), Q4, new THREE.Vector3(r, len, r)); ribs.setMatrixAt(k, M4); }); ribs.castShadow = true; grp.add(ribs);
    // 나무형 기둥: 줄기(지면~8m)에서 4갈래로 갈라져 셸 하부를 받친다
    const parts = [];
    for (const s of [22, 38, 54, 68]) { const d = 16; const base = at(s, 0, d), top = at(s, 8.5, d); parts.push([base, top, .55]);
      for (const [es, ed] of [[-6, -5], [6, -5], [-5, 5], [5, 5]]) { const ss = Math.min(s1, Math.max(s0, s + es)), dd2 = Math.min(d1, Math.max(d0, d + ed)); const end = at(ss, Y(ss, dd2) - .3, dd2); parts.push([top, end, .3]); }
      addCollider(base.x, base.z, .9); }
    const trees = new THREE.InstancedMesh(cyl, wm, parts.length);
    parts.forEach(([a, b, r], k) => { const dir = b.clone().sub(a); const len = dir.length(); Q4.setFromUnitVectors(up, dir.normalize()); M4.compose(a.clone().add(b).multiplyScalar(.5), Q4, new THREE.Vector3(r, len, r)); trees.setMatrixAt(k, M4); }); trees.castShadow = true; grp.add(trees); }
  scene.add(grp); world.hakMat = wallMat; world.hakGlass = glassMat; world.hakDia = diaMat;
}
function buildKushida() {
  // 구시다 신사(櫛田神社) — OpenStreetMap 실측 외곽선(way 45779975)과 경내 건물 실제 배치 기반
  // 배전(拝殿) 정면은 누문(楼門, 북동쪽)을 향함 · 飾り山笠는 남문 옆 · 櫛田の銀杏은 동쪽
  const PRECINCT = [[-326.5,190.4],[-326.5,188.3],[-331.9,180.5],[-330.9,178.3],[-340.2,170],[-338,165.7],[-345.1,160.6],[-343.4,157.8],[-350,152.7],[-349.2,149.6],[-351.3,148.1],[-352,144.2],[-354.5,141.5],[-357.3,138.2],[-356.6,135.2],[-360.8,132.4],[-361.1,128.1],[-368.3,124.3],[-366.3,115.5],[-370.4,114],[-399.3,113],[-409.5,136.7],[-452.8,157.6],[-429,191.3],[-387.9,234.1],[-385.7,235.8],[-381.5,232.9],[-381.5,230.3],[-383.7,224.2],[-330,193.5]];
  const HAIDEN = [[-367,149.3],[-364.4,147.8],[-365.9,145],[-385.2,155.8],[-391.7,159.4],[-388.9,164.4],[-384.8,162.1],[-383.7,164],[-385.6,165],[-384.5,167],[-386.4,168.1],[-382.8,174.5],[-381.3,173.7],[-380.2,175.8],[-377.7,174.4],[-376.3,176.9],[-366.3,171.3],[-365.8,172.2],[-365.4,172.9],[-361,170.4],[-361.6,169.3],[-357.1,166.8]];
  const CORRIDOR = [[-351.2,172],[-388,191.7],[-389.5,188.8],[-395.1,178.7],[-402.3,165.8],[-392.3,159.5],[-389.2,164.4],[-396.7,168.7],[-387,187.3],[-378.4,183.2],[-380.4,179.5],[-365.8,172.2],[-365.4,172.9],[-361,170.4],[-361.6,169.3],[-357.1,166.8],[-354.6,165.7]];
  const MUSEUM = [[-393.1,142.2],[-399.7,131.5],[-413.5,139.9],[-411.6,143],[-422.1,149.4],[-423.6,146.9],[-427.2,149.1],[-422.7,156.5],[-416.6,152.8],[-413.6,154.6]];
  const OBB = { haiden: [-372.8, 162.93, 29.55, 24.62, 2.6314], romon: [-418.5, 192.3, 11.85, 9.5, 1.0391], temizu: [-402.42, 191.94, 5.32, 4.56, -0.4889], south: [-374.55, 121.39, 2.32, 12.13, 1.837],
    north: [-387.3, 228.6, 8.03, 6.96, 1.0002], inari: [-330.73, 187.26, 6.72, 8.18, -0.7959], yama: [-378.1, 146.8, 12.59, 3.8, 2.6601], museum: [-410.34, 145.34, 32.72, 12.57, 2.5948] };
  const grp = new THREE.Group(); grp.name = 'KUSHIDA';
  const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: .75, ...o });
  const ver = M(0xc23a2b, { roughness: .55 }), verD = M(0x8f2a20), white = M(0xe0d9ca, { roughness: .9 }), wood = M(0x4a3426), roofC = 0x3b3c3e,
    stone = M(0x8f8b82, { roughness: .95 }), gravel = M(0xa69d8b, { roughness: 1 }), pave = M(0x99938a, { roughness: .95 }), gold = M(0xd8b04a, { metalness: .7, roughness: .35 }), straw = M(0xcdb878, { roughness: 1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: roofC, roughness: .6, metalness: .25, side: THREE.DoubleSide });
  // 지면: 실제 경내 외곽선
  const shp = new THREE.Shape(PRECINCT.map(([x, z]) => new THREE.Vector2(x, -z)));
  const gm = new THREE.Mesh(new THREE.ShapeGeometry(shp).rotateX(-Math.PI / 2), gravel); gm.position.y = .04; gm.receiveShadow = true; grp.add(gm);
  // 다각형 벽 압출
  const walls = (P, y0, y1, mat) => { const pos = []; for (let i = 0; i < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[(i + 1) % P.length]; pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.material.side = THREE.DoubleSide; m.castShadow = m.receiveShadow = true; grp.add(m); return m; };
  const cap = (P, y, mat) => { const s = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, -z))); const m = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2), mat); m.position.y = y; m.material.side = THREE.DoubleSide; m.castShadow = true; grp.add(m); return m; };
  const pillarsOn = (P, y0, h, step = 2.6, r = .3) => { for (let i = 0; i < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[(i + 1) % P.length]; const L = Math.hypot(bx - ax, bz - az); const n = Math.max(1, Math.round(L / step));
      for (let k = 0; k < n; k++) { const t = k / n; const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 10), ver); c.position.set(ax + (bx - ax) * t, y0 + h / 2, az + (bz - az) * t); c.castShadow = true; grp.add(c); } } };
  // OBB 로컬 좌표계: 원점=중심, +x=장축(ang)
  const local = (k) => { let [x, z, w, d, a] = OBB[k]; const s = new THREE.Group(); s.position.set(x, 0, z); s.rotation.y = -a; grp.add(s); return { s, w, d }; };
  const lbox = (s, w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y + h / 2, z); m.castShadow = m.receiveShadow = true; s.add(m); return m; };
  const lcyl = (s, r, h, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat); m.position.set(x, y + h / 2, z); m.castShadow = true; s.add(m); return m; };
  // 곡선 처마 우진각 지붕 (로컬 x=장축)
  const roof = (s, w, d, h, oh, y0, x = 0, z = 0) => {
    const W = w / 2 + oh, D = d / 2 + oh, rid = Math.max(.4, (w - d) / 2), N = 6, P = [];
    const side = (e0, e1, r0, r1) => { for (let i = 0; i < N; i++) { const a = i / N, b = (i + 1) / N, ya = y0 + h * Math.pow(a, 1.6), yb = y0 + h * Math.pow(b, 1.6); const L = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        const p0 = L(e0, r0, a), p1 = L(e1, r1, a), p2 = L(e1, r1, b), p3 = L(e0, r0, b); P.push(p0[0], ya, p0[1], p1[0], ya, p1[1], p2[0], yb, p2[1], p0[0], ya, p0[1], p2[0], yb, p2[1], p3[0], yb, p3[1]); } };
    const c = [[-W, -D], [W, -D], [W, D], [-W, D]], r = [[-rid, 0], [rid, 0], [rid, 0], [-rid, 0]];
    side(c[0], c[1], r[0], r[1]); side(c[1], c[2], r[1], r[2]); side(c[2], c[3], r[2], r[3]); side(c[3], c[0], r[3], r[0]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, roofMat); m.position.set(x, 0, z); m.castShadow = true; s.add(m);
    for (const [bw, bd, bx, bz] of [[W * 2, .35, 0, -D], [W * 2, .35, 0, D], [.35, D * 2, -W, 0], [.35, D * 2, W, 0]]) lbox(s, bw, .28, bd, wood, x + bx, y0 - .28, z + bz);
    lbox(s, rid * 2 + .8, .55, .6, M(roofC), x, y0 + h - .1, z); for (const q of [-1, 1]) lbox(s, .5, .9, .7, M(roofC), x + q * (rid + .3), y0 + h - .2, z); };
  const txt = (s, text, w, h, x, y, z, ry, vertical) => { const c = document.createElement('canvas'); c.width = vertical ? 128 : 512; c.height = vertical ? 64 + 80 * text.length : 160; const g = c.getContext('2d'); g.fillStyle = '#1d1a16'; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = '#c9a646'; g.lineWidth = 8; g.strokeRect(6, 6, c.width - 12, c.height - 12); g.fillStyle = '#e8c766'; g.font = '700 70px "Noto Serif JP","Hiragino Mincho ProN",serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (vertical) [...text].forEach((ch, i) => g.fillText(ch, 64, 72 + i * 80)); else { g.font = '700 92px "Noto Serif JP","Hiragino Mincho ProN",serif'; g.fillText(text, 256, 84); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, roughness: .5 })); m.position.set(x, y, z); m.rotation.y = ry; s.add(m); return m; };
  // ① 배전(拝殿): 실제 외곽선 압출 + OBB 지붕, 정면(+x 끝)은 누문 쪽
  cap(HAIDEN, .9, stone); walls(HAIDEN, 0, .9, stone); walls(HAIDEN, .9, 6.2, white); pillarsOn(HAIDEN, .9, 5.6, 2.8, .32);
  { const { s, w, d } = local('haiden'); lbox(s, w + .6, .6, d + .6, verD, 0, 6.2, 0); roof(s, w, d, 6.6, 2.8, 6.8);
    const fx = w / 2; // 정면 끝
    for (const q of [-3.2, 3.2]) lcyl(s, .32, 5.4, ver, fx + 3.2, .9, q);
    lbox(s, 4.2, .45, 8, verD, fx + 1.6, 6.0, 0);
    { const g = new THREE.BufferGeometry(); const y0 = 6.45, y1 = 8.4, xf = fx + 4.8, xb = fx - .2; g.setAttribute('position', new THREE.Float32BufferAttribute([xf, y0, -4.8, xf, y0, 4.8, xb, y1, 4.8, xf, y0, -4.8, xb, y1, 4.8, xb, y1, -4.8], 3)); g.computeVertexNormals(); s.add(new THREE.Mesh(g, roofMat)); }
    const rope = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 5.6, -3.4), new THREE.Vector3(0, 4.85, 0), new THREE.Vector3(0, 5.6, 3.4)]), 24, .42, 12, false);
    const rm = new THREE.Mesh(rope, straw); rm.position.x = fx + 3.25; s.add(rm);
    for (const q of [-1.6, 0, 1.6]) lbox(s, .5, 1.0, .06, white, fx + 3.25, 3.9, q);
    lbox(s, 1.0, .9, 2.6, wood, fx + 1.2, .9, 0); // 새전함
    lbox(s, 2.4, .5, 6.4, stone, fx + 2.2, 0, 0);
    txt(s, '櫛田神社', 3.2, 1.0, fx + 4.6, 6.75, 0, Math.PI / 2); }
  // ② 회랑(回廊): 실제 ㄷ자 외곽선, 주홍 기둥 + 흰 벽 + 지붕
  walls(CORRIDOR, 0, 4.0, white); pillarsOn(CORRIDOR, 0, 4.0, 2.4, .26); walls(CORRIDOR, 4.0, 4.5, verD); cap(CORRIDOR, 4.5, roofMat); cap(CORRIDOR, 4.55, roofMat).position.y = 5.3;
  walls(CORRIDOR, 4.5, 5.3, roofMat);
  // ③ 누문(楼門) + 干支 恵方盤 + 초롱
  { const { s, w, d } = local('romon'); const W = Math.max(w, d) - 1.6, D = Math.min(w, d) - 1.6; const sw = w >= d ? 0 : Math.PI / 2; const g2 = new THREE.Group(); g2.rotation.y = sw; s.add(g2);
    for (const x of [-W / 2, -W / 6, W / 6, W / 2]) for (const z of [-D / 2, D / 2]) lcyl(g2, .34, 6.2, ver, x, 0, z);
    lbox(g2, W + .6, .5, D + .6, verD, 0, 6.2, 0); lbox(g2, W - 1.6, 2.6, D - .6, white, 0, 6.7, 0); for (const x of [-W / 2, W / 2]) lbox(g2, .4, 2.6, D - .2, ver, x, 6.7, 0);
    roof(g2, W, D, 3.6, 2.0, 9.3); lbox(g2, W + 1.2, .3, D + 1.2, wood, 0, 6.0, 0);
    const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.translate(256, 256);
    g.fillStyle = '#f4efe3'; g.beginPath(); g.arc(0, 0, 250, 0, 7); g.fill(); g.lineWidth = 14; g.strokeStyle = '#b8892e'; g.stroke();
    const zod = '子丑寅卯辰巳午未申酉戌亥'; g.font = '700 48px "Noto Serif JP",serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2 - Math.PI / 2; g.fillStyle = i % 2 ? '#1e1b17' : '#a3261d'; g.fillText(zod[i], Math.cos(a) * 190, Math.sin(a) * 190); }
    g.fillStyle = '#c9a646'; g.beginPath(); g.moveTo(0, -150); g.lineTo(26, 40); g.lineTo(-26, 40); g.closePath(); g.fill(); g.beginPath(); g.arc(0, 0, 34, 0, 7); g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const disc = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48), new THREE.MeshStandardMaterial({ map: t, roughness: .5, side: THREE.DoubleSide })); disc.rotation.x = -Math.PI / 2; disc.position.y = 5.95; g2.add(disc);
    const lanM = new THREE.MeshStandardMaterial({ color: 0xe8dcc4, emissive: 0xffd9a0, emissiveIntensity: TIMES[timeIdx].night ? 1.4 : 0, roughness: .8 }); (world.signMats = world.signMats || []).push(lanM);
    for (const zz of [-D / 2 - .6, D / 2 + .6]) for (let i = -3; i <= 3; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(.34, 12, 10).scale(1, 1.35, 1), lanM); l.position.set(i * (W / 7.5), 5.4, zz); g2.add(l); }
    txt(g2, '櫛田宮', .8, 2.2, 0, 7.9, D / 2 + .35, 0, true); txt(g2, '櫛田宮', .8, 2.2, 0, 7.9, -D / 2 - .35, Math.PI, true); }
  // ④ 테미즈야(手水舎)
  { const { s, w, d } = local('temizu'); for (const x of [-w / 2 + .3, w / 2 - .3]) for (const z of [-d / 2 + .3, d / 2 - .3]) lcyl(s, .18, 3, wood, x, 0, z); roof(s, w - .6, d - .6, 1.8, .9, 3.0); lbox(s, w * .55, .8, d * .35, stone, 0, 0, 0); }
  // ⑤ 남문·북문: 지붕 있는 문
  for (const k of ['south', 'north']) { const { s, w, d } = local(k); const W = Math.max(w, d), D = Math.min(w, d); const g2 = new THREE.Group(); g2.rotation.y = w >= d ? 0 : Math.PI / 2; s.add(g2);
    for (const x of [-W / 2 + .4, -W / 6, W / 6, W / 2 - .4]) for (const z of [-D / 2 + .3, D / 2 - .3]) lcyl(g2, .26, 4.2, k === 'north' ? ver : wood, x, 0, z);
    lbox(g2, W, .4, D, verD, 0, 4.2, 0); roof(g2, W, D, 1.8, 1.0, 4.6); }
  // ⑥ 하카타 역사관(博多歴史館): 실제 외곽선, 흰 벽 + 검은 기와 지붕
  walls(MUSEUM, 0, 1.0, stone); walls(MUSEUM, 1.0, 6.5, white); cap(MUSEUM, 6.5, M(0x4a3426)); { const { s, w, d } = local('museum'); roof(s, w - 1.5, d - 1.5, 2.8, 1.2, 6.6); }
  // ⑦ 시메카케 이나리 신사(注連懸稲荷神社)
  { const { s, w, d } = local('inari'); lbox(s, w - 1, .6, d - 1, stone, 0, 0, 0); lbox(s, w - 2.2, 3, d - 2.2, ver, 0, .6, 0); roof(s, w - 2, d - 2, 2.2, 1.0, 3.6); }
  // ⑧ 가자리야마카사(飾り山笠) 전시 오두막: 실제 위치(남문 옆)
  { const { s, w, d } = local('yama');
    for (const x of [-w / 2 + .3, 0, w / 2 - .3]) for (const z of [-d / 2 + .2, d / 2 - .2]) lcyl(s, .22, 13, wood, x, 0, z);
    lbox(s, w + .4, .5, d + .4, wood, 0, 13, 0); roof(s, w, d, 1.6, .8, 13.5); lbox(s, w, 13, .2, wood, 0, 0, d / 2 - .1);
    const cols = [0xc6302b, 0xe2b040, 0x2e5ca8, 0x2f8a4e, 0xf0eadf, 0x7a3fa0];
    for (const cx of [-w / 4, w / 4]) { lbox(s, 3.0, 1.2, 2.6, M(0x2a2018), cx, 0, 0);
      for (let k = 0; k < 7; k++) { const sz = 2.8 - k * .28, y = 1.3 + k * 1.55; lbox(s, sz, 1.3, Math.min(2.4, sz * .8), M(cols[(k + (cx > 0 ? 3 : 0)) % cols.length], { roughness: .5 }), cx, y, 0); lbox(s, sz * .92, .22, Math.min(2.2, sz * .74), gold, cx, y + 1.3, 0); }
      const top = new THREE.Mesh(new THREE.ConeGeometry(.7, 1.8, 8), M(0xe2b040, { metalness: .5, roughness: .35 })); top.position.set(cx, 12.3, 0); s.add(top); }
    const lit = new THREE.PointLight(0xffe2b0, TIMES[timeIdx].night ? 8 : 0, 22, 1.6); lit.position.set(0, 6, -4); s.add(lit); world.kushidaLight = lit; }
  // ⑨ 말 동상(馬の彫像) · 은행나무 아래 낙엽 (나무는 가로수 elm 모델로 treeItems에서)
  { const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.0, 2.2), stone); b.position.set(-398, .5, 186); grp.add(b); const h = new THREE.Mesh(new THREE.BoxGeometry(.7, 1.3, 1.9), M(0x3a3226, { metalness: .6, roughness: .4 })); h.position.set(-398, 1.65, 186); grp.add(h); }
  { const f = new THREE.Mesh(new THREE.CircleGeometry(7, 24).rotateX(-Math.PI / 2), M(0xe8c040, { roughness: 1 })); f.position.set(-435, .08, 175); grp.add(f); }
  scene.add(grp);
  // 충돌: 건물 외곽선 따라 원형 콜라이더
  const colP = P => { for (let i = 0; i < P.length; i++) { const [ax, az] = P[i], [bx, bz] = P[(i + 1) % P.length]; const L = Math.hypot(bx - ax, bz - az); for (let t = 0; t <= L; t += 2) addCollider(ax + (bx - ax) * t / L, az + (bz - az) * t / L, 1.1); } };
  colP(HAIDEN); colP(CORRIDOR); colP(MUSEUM);
  for (const k of ['inari', 'yama']) { const [x, z, w, d] = OBB[k]; addCollider(x, z, Math.min(w, d) / 2 + .4); }
}
function buildStorefronts(list) {
  if (!list.length) return;
  const tex = sfInteriorAtlas();
  const G = { win: { p: [], u: [], n: [], pan: [], room: [], tan: [] }, frm: { p: [], c: [], n: [] }, awn: { p: [], c: [], n: [], u: [] }, lan: { p: [], c: [], n: [] } };
  const C = new THREE.Color(), R = rng(4242);
  const push = (B, P, N, col, uv) => { for (let i = 0; i < P.length; i++) { B.p.push(...P[i]); B.n.push(...N); if (B.c) B.c.push(col.r, col.g, col.b); if (uv && B.u) B.u.push(...uv[i]); } };
  const quad = (B, a, b, c2, d, N, col, uv) => push(B, [a, b, c2, a, c2, d], N, col, uv ? [uv[0], uv[1], uv[2], uv[0], uv[2], uv[3]] : null);
  const box = (B, ox, oy, oz, ux, uz, nx, nz, w, h, dp, col) => { // 벽 기준 박스: 중심(ox,oz), 폭 w(접선), 높이 h, 돌출 dp
    const pt = (s, y, t) => [ox + ux * s + nx * t, oy + y, oz + uz * s + nz * t];
    const hw = w / 2;
    quad(B, pt(-hw, 0, dp), pt(hw, 0, dp), pt(hw, h, dp), pt(-hw, h, dp), [nx, 0, nz], col);
    quad(B, pt(-hw, h, 0), pt(-hw, h, dp), pt(hw, h, dp), pt(hw, h, 0), [0, 1, 0], col);
    quad(B, pt(-hw, 0, 0), pt(hw, 0, 0), pt(hw, 0, dp), pt(-hw, 0, dp), [0, -1, 0], col);
    quad(B, pt(-hw, 0, 0), pt(-hw, 0, dp), pt(-hw, h, dp), pt(-hw, h, 0), [-ux, 0, -uz], col);
    quad(B, pt(hw, 0, dp), pt(hw, 0, 0), pt(hw, h, 0), pt(hw, h, dp), [ux, 0, uz], col);
  };
  const ranges = [];
  for (const f of list) {
    const k = SF_KIND(f.ty); const { ux, uz, nx, nz } = f; const w = Math.max(2.2, f.w);
    const ox = f.cx - nx * .04, oz = f.cz - nz * .04; // 간판 면보다 살짝 안쪽
    const st0 = { win: G.win.p.length / 3, frm: G.frm.p.length / 3, awn: G.awn.p.length / 3, lan: G.lan.p.length / 3 };
    // 쇼윈도(실내 원근 텍스처)
    const u0 = (k % 4) / 4, u1 = u0 + .25, v0 = Math.floor(k / 4) / 2, v1 = v0 + .5;
    const pt = (s, y, t = 0) => [ox + ux * s + nx * t, y, oz + uz * s + nz * t];
    const nPan = Math.max(1, Math.round(w / 2.9));
    for (let q = 0; q < nPan; q++) { const s0 = -w / 2 + q * w / nPan, s1 = s0 + w / nPan;
      const flip = R() < .5; const ua = flip ? u1 : u0, ub = flip ? u0 : u1;
      quad(G.win, pt(s0, .08), pt(s1, .08), pt(s1, 2.72), pt(s0, 2.72), [nx, 0, nz], null, [[ua, v1], [ub, v1], [ub, v0], [ua, v0]]);
      for (const [a0, b0] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { G.win.pan.push(a0, b0); G.win.room.push(s1 - s0, k, 0); G.win.tan.push(ux, 0, uz); } }
    // 프레임: 상부 파사드 띠(간판 받침) · 양옆 기둥 · 하부 걸레받이
    const bg = new THREE.Color(f.st && f.st.bg ? f.st.bg : '#333');
    C.copy(bg).multiplyScalar(.55); box(G.frm, ox, 2.72, oz, ux, uz, nx, nz, w + .3, .32, .16, C);
    C.set(k === 1 || k === 2 || k === 3 ? 0x3a2a20 : 0x2a2c30); box(G.frm, ox - ux * (w / 2 + .08), 0, oz - uz * (w / 2 + .08), ux, uz, nx, nz, .16, 2.72, .14, C); box(G.frm, ox + ux * (w / 2 + .08), 0, oz + uz * (w / 2 + .08), ux, uz, nx, nz, .16, 2.72, .14, C);
    C.set(0x55585c); box(G.frm, ox, 0, oz, ux, uz, nx, nz, w, .1, .08, C);
    // 차양 (카페·베이커리·레스토랑 일부·옷가게 일부)
    if (k === 3 || (k === 1 && R() < .45) || (k === 4 && R() < .4) || (k === 5 && R() < .25)) {
      const awC = [0x1f4f3a, 0x8a1f24, 0x1d2f55, 0x2b2b2b, 0xb5651d, 0x5a3a28][(R() * 6) | 0]; C.set(awC);
      const dep = 1.25, yT = 3.02, yB = 2.55;
      const a = pt(-w / 2 - .1, yT, .1), b = pt(w / 2 + .1, yT, .1), c2 = pt(w / 2 + .1, yB, dep), d = pt(-w / 2 - .1, yB, dep);
      const ny = dep, nn = yT - yB, L = Math.hypot(ny, nn);
      quad(G.awn, a, b, c2, d, [nx * nn / L, ny / L, nz * nn / L], C, [[0, 0], [w * 2, 0], [w * 2, 1], [0, 1]]);
      quad(G.awn, d, c2, pt(w / 2 + .1, yB - .22, dep), pt(-w / 2 - .1, yB - .22, dep), [nx, 0, nz], C, [[0, .9], [w * 2, .9], [w * 2, 1], [0, 1]]);
      for (const sg of [-1, 1]) { const e0 = pt(sg * (w / 2 + .1), yT, .1), e1 = pt(sg * (w / 2 + .1), yB, dep), e2 = pt(sg * (w / 2 + .1), yB - .22, dep), e3 = pt(sg * (w / 2 + .1), yB - .22, .1);
        const N = [ux * sg, 0, uz * sg]; push(G.awn, sg > 0 ? [e0, e1, e2, e0, e2, e3] : [e0, e2, e1, e0, e3, e2], N, C, [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]); }
    }
    // 노렌(일식당) · 붉은 등롱(이자카야)
    if (k === 1 && /ラーメン|らーめん|拉麺|屋|亭|うどん|そば|寿司|鮨|丼|食堂|定食|焼|天ぷら|とんかつ/.test(f.name || '') || (k === 1 && R() < .25)) {
      C.set([0x1c2a4a, 0x3a1414, 0xe8e2d0, 0x14281e][(R() * 4) | 0]);
      const nw = Math.min(1.8, w * .5); for (let i = 0; i < 3; i++) { const s0 = -nw / 2 + i * nw / 3 + .02, s1 = s0 + nw / 3 - .04; quad(G.awn, pt(s0, 2.6, .3), pt(s1, 2.6, .3), pt(s1, 1.85, .3), pt(s0, 1.85, .3), [nx, 0, nz], C, [[.02, .5], [.02, .5], [.02, .5], [.02, .5]]); }
      box(G.frm, ox, 2.6, oz, ux, uz, nx, nz, nw + .2, .05, .34, C.set(0x5a4030));
    }
    if (k === 2 || (k === 1 && R() < .3)) {
      for (const sg of [-1, 1]) { const lx = ox + ux * sg * (w / 2 + .05) + nx * .45, lz = oz + uz * sg * (w / 2 + .05) + nz * .45;
        C.set(R() < .8 ? 0xff3322 : 0xffe0a0); const H = [], seg = 8;
        for (let i = 0; i < seg; i++) { const a0 = i / seg * 6.283, a1 = (i + 1) / seg * 6.283;
          for (const [y0, r0, y1, r1] of [[1.95, .12, 2.12, .2], [2.12, .2, 2.38, .2], [2.38, .2, 2.55, .12]]) {
            const p00 = [lx + Math.cos(a0) * r0, y0, lz + Math.sin(a0) * r0], p01 = [lx + Math.cos(a1) * r0, y0, lz + Math.sin(a1) * r0], p10 = [lx + Math.cos(a0) * r1, y1, lz + Math.sin(a0) * r1], p11 = [lx + Math.cos(a1) * r1, y1, lz + Math.sin(a1) * r1];
            push(G.lan, [p00, p10, p11, p00, p11, p01], [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)], C); } } }
    }
    // 입간판(A보드)
    if (R() < .45 && k !== 6 && k !== 7) { const s0 = (R() - .5) * (w - 1), t0 = .9 + R() * .5; C.set([0x1f1f1f, 0xf2efe8, 0x2b4a2b, 0x6b2a20][(R() * 4) | 0]);
      box(G.frm, ox + ux * s0 + nx * t0, 0, oz + uz * s0 + nz * t0, ux, uz, nx, nz, .55, .95, .38, C); }
    ranges.push([f.rec, st0]);
  }
  const mk = (B, mat, hasC, hasU) => { if (!B.p.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.n, 3)); if (hasC) g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3)); if (hasU) g.setAttribute('uv', new THREE.Float32BufferAttribute(B.u, 2)); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; signGroup.add(m); return g; };
  // 쇼윈도: 인테리어 매핑 셰이더 — 유리 뒤에 실제 깊이가 있는 방(바닥·천장 조명·옆벽 진열대·안쪽 벽)이 시점에 따라 입체로 보임
  const winMat = new THREE.ShaderMaterial({
    uniforms: { tInt: { value: TEX.sfInt || tex }, uNight: { value: TIMES[timeIdx].night ? 1 : 0 }, uSky: { value: new THREE.Color(0x9fb4c8) } },
    vertexShader: `attribute vec2 aPan; attribute vec3 aRoom; attribute vec3 aTan; varying vec3 vW; varying vec2 vPan; varying vec3 vRoom; varying vec3 vT; varying vec3 vN;
      void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vPan = aPan; vRoom = aRoom; vT = aTan; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D tInt; uniform float uNight; uniform vec3 uSky; varying vec3 vW; varying vec2 vPan; varying vec3 vRoom; varying vec3 vT; varying vec3 vN;
      ${ROOM_GLSL}
      void main(){
        vec3 rdW = normalize(vW - cameraPosition);
        vec3 rd = vec3(dot(rdW, normalize(vT)), rdW.y, -dot(rdW, normalize(vN)));
        rd.z = max(rd.z, .03);
        float W = vRoom.x, H = 2.64;
        vec3 col = roomShade(vec3(vPan.x * W, vPan.y * H, 0.0), rd, vec3(W, H, 3.4), vRoom.y, vRoom.z, tInt);
        col *= mix(.95, 1.2, uNight);
        float fr = pow(1.0 - clamp(rd.z, 0.0, 1.0), 4.0) * .65 + .05;
        col = mix(col, sRGBl(uSky) * mix(1.0, .08, uNight), fr);
        float ex = vPan.x * W, ey = vPan.y * H;
        float frm = step(ex, .05) + step(W - .05, ex) + step(ey, .06) + step(H - .05, ey) + step(abs(ex - W * .5), .025) * step(.25, vPan.y);
        col = mix(col, vec3(.02), clamp(frm, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    polygonOffset: true, polygonOffsetFactor: -1 });
  const frmMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .6, metalness: .2, side: THREE.DoubleSide });
  const awTex = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 64); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(0, 0, 32, 64); g.fillStyle = 'rgba(0,0,0,.15)'; g.fillRect(0, 58, 64, 6); for (let i = 0; i < 64; i += 8) { g.fillStyle = '#ddd'; g.beginPath(); g.arc(i + 4, 60, 4, 0, 3.14); g.fill(); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const awnMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: awTex, roughness: .85, side: THREE.DoubleSide });
  const lanMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff5533, emissiveIntensity: .25, roughness: .7, side: THREE.DoubleSide });
  const gs = { win: mk(G.win, winMat, false, true), frm: mk(G.frm, frmMat, true, false), awn: mk(G.awn, awnMat, true, true), lan: mk(G.lan, lanMat, true, false) };
  if (gs.win) { gs.win.setAttribute('aPan', new THREE.Float32BufferAttribute(G.win.pan, 2)); gs.win.setAttribute('aRoom', new THREE.Float32BufferAttribute(G.win.room, 3)); gs.win.setAttribute('aTan', new THREE.Float32BufferAttribute(G.win.tan, 3)); }
  world.sfWinMat = winMat;
  world.sfMats = [[lanMat, .25, 1.6]];
  if (TIMES[timeIdx].night) world.sfMats.forEach(([m, d, n]) => m.emissiveIntensity = n);
  // 간판 벽면 스냅(adjustSigns)과 함께 움직이도록 정점 범위 등록
  for (let i = 0; i < ranges.length; i++) { const [rec, st0] = ranges[i], nx2 = ranges[i + 1] ? ranges[i + 1][1] : { win: G.win.p.length / 3, frm: G.frm.p.length / 3, awn: G.awn.p.length / 3, lan: G.lan.p.length / 3 };
    for (const key of ['win', 'frm', 'awn', 'lan']) if (gs[key] && nx2[key] > st0[key]) rec.parts.push([gs[key], st0[key], nx2[key]]); }
  console.log('storefronts', list.length);
}
function pointInRing(x, z, ring) { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) c = !c; } return c; }
// 신호 주기: 그룹0 청(0-9) 황(9-12) 적(12-24) / 그룹1 반대
let sigPhaseLast = -1;
const lampLights = [];
for (let i = 0; i < 8; i++) { const l = new THREE.PointLight(0xffd29a, 0, 26, 1.6); scene.add(l); lampLights.push(l); }
function updateLampLights(cx, cz, night) {
  const items = world.props.lampItems; if (!items) return;
  const best = [];
  for (const it of items) { const dx = it.x - cx, dz = it.z - cz, d = dx * dx + dz * dz; if (d > 14400) continue; best.push([d, it, 0]); }
  for (const it of world.props.poleItems) { if (!it.lamp) continue; const dx = it.x - cx, dz = it.z - cz, d = dx * dx + dz * dz; if (d > 6400) continue; best.push([d, it, 1]); }
  best.sort((a, b) => a[0] - b[0]);
  lampLights.forEach((l, i) => { const b = best[i]; if (!b || night < .5) { l.intensity = 0; return; } const it = b[1]; if (b[2]) { l.position.set(it.x - Math.cos(it.ry) * 1.0, 6.5, it.z + Math.sin(it.ry) * 1.0); l.intensity = 45; } else { l.position.set(it.x + Math.sin(it.ry) * 1.85, 7.4, it.z + Math.cos(it.ry) * 1.85); l.intensity = 95; } });
}
const SIG_ON = [new THREE.Color(0x19e3b5), new THREE.Color(0xffb300), new THREE.Color(0xff2a1a)], SIG_OFF = new THREE.Color(0x1a1c1f);
function updateSignals(t) {
  if (!world.sigLamps) return;
  const step = Math.floor(t * 2); if (step === sigPhaseLast) return; sigPhaseLast = step;
  for (let li = 0; li < 3; li++) for (const im of world.sigLamps[li]) {
    const items = im.userData.items;
    items.forEach((s, i) => {
      const tt = ((t / 24 + s.ph) % 1) * 24; const tg = s.grp ? (tt + 12) % 24 : tt;
      const st = tg < 9 ? 0 : tg < 12 ? 1 : 2;
      im.setColorAt(i, st === li ? SIG_ON[li] : SIG_OFF);
    });
    im.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------ ground: 콘크리트 바닥 + 보도 + 강 (항공사진은 지도용으로만)
const groundGroup = new THREE.Group();
scene.add(groundGroup);
const groundTiles = [];
function lon2x(lon, z) { return (lon + 180) / 360 * 2 ** z; }
function lat2y(lat, z) { const r = lat * D2R; return (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * 2 ** z; }
function x2lon(x, z) { return x / 2 ** z * 360 - 180; }
function y2lat(y, z) { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return Math.atan(Math.sinh(n)) / D2R; }
let groundTotal = 0, groundDone = 0;
function addMapTiles(z, w, e, n, sth) { // 지도(미니맵/전체지도) 배경 이미지
  for (let x = Math.floor(lon2x(w, z)); x <= Math.floor(lon2x(e, z)); x++) for (let y = Math.floor(lat2y(n, z)); y <= Math.floor(lat2y(sth, z)); y++) {
    const rec = { nw: geo(y2lat(y, z), x2lon(x, z)), se: geo(y2lat(y + 1, z), x2lon(x + 1, z)), img: null, z };
    groundTiles.push(rec); groundTotal++;
    const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { rec.img = im; groundDone++; }; im.onerror = () => groundDone++;
    im.src = `https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${z}/${x}/${y}.jpg`;
  }
}
addMapTiles(17, 130.3905, 130.4275, 33.6008, 33.5815);
const groundMat = new THREE.MeshStandardMaterial({ map: TEX.concrete, color: 0xa9a7a2, roughness: .95, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc });
{
  const g = new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 14000 / 6, uv.getY(i) * 14000 / 6);
  const base = new THREE.Mesh(g, groundMat); base.receiveShadow = true; base.renderOrder = -1; groundGroup.add(base);
}

// ------------------------------------------------------------ PLATEAU 도로 모델(LOD1, MVT) → 보도/도로 부지 (차도는 OSM 리본이 위에 깔림)
const ROAD_MVT = 'https://assets.cms.plateau.reearth.io/assets/91/5013bc-268b-4415-b4e9-10565975ae49/40130_fukuoka-shi_city_2024_citygml_2_op_tran_mvt_lod1/{z}/{x}/{y}.mvt';
const roadPolys = []; // [{outer:[[e,n],...], holes:[...]}] 지도용
let roadsReady = 0, roadsTotal = 0;
const o0 = geo(ORIGIN.lat, ORIGIN.lon);
function en(p) { const d = p.clone().sub(o0); return [d.dot(E_DIR), d.dot(N_DIR)]; }
let VTlib = null;
async function vtLibs() { if (!VTlib) VTlib = { VectorTile: (await import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm')).VectorTile, Pbf: (await import('https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm')).default }; return VTlib; }
// MVT feature → 로컬 링 [[x,z],...] (+ 타일 경계 위 변 표시)
function featRings(f, x, y, z) {
  const ext = f.extent, geom = f.loadGeometry(), out = [];
  for (const ring of geom) {
    const pts = ring.map(p => { const lo = x2lon(x + p.x / ext, z), la = y2lat(y + p.y / ext, z); const v = geo(la, lo); return [v.x, v.z, p.x, p.y]; });
    if (pts.length > 1 && pts[0][2] === pts[pts.length - 1][2] && pts[0][3] === pts[pts.length - 1][3]) pts.pop();
    out.push(pts);
  }
  return out;
}
function ringArea(r) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][2] - r[i][2]) * (r[j][3] + r[i][3]); return a; }
function groupPolys(rings) { // MVT: 외곽/구멍을 면적 부호로 구분
  const polys = []; let cur = null;
  for (const r of rings) { if (r.length < 3) continue; const a = ringArea(r); if (a === 0) continue; if (!cur || a > 0 === cur.sign) { cur = { sign: a > 0, rings: [r] }; polys.push(cur); } else cur.rings.push(r); }
  return polys.map(p => p.rings);
}
async function loadRoads() {
  let L; try { L = await vtLibs(); } catch (e) { console.warn('road libs', e); return; }
  const z = 16;
  const jobs = [];
  for (let x = Math.floor(lon2x(130.3880, z)); x <= Math.floor(lon2x(130.4300, z)); x++) for (let y = Math.floor(lat2y(33.6030, z)); y <= Math.floor(lat2y(33.5795, z)); y++) jobs.push([x, y]);
  roadsTotal = jobs.length;
  const pos = [];
  await Promise.all(jobs.map(async ([x, y]) => {
    try {
      const vt = new L.VectorTile(new L.Pbf(await (await fetch(ROAD_MVT.replace('{z}', z).replace('{x}', x).replace('{y}', y))).arrayBuffer()));
      const Ly = vt.layers.Road; if (Ly) for (let i = 0; i < Ly.length; i++) {
        const f = Ly.feature(i); if (f.type !== 3) continue;
        for (const rings of groupPolys(featRings(f, x, y, z))) {
          const rr = rings.map(r => r.map(p => [p[0], p[1]]));
          pos.push(...triPoly(rr));
          roadPolys.push({ outer: rr[0].map(p => en(new THREE.Vector3(p[0], 0, p[1]))), holes: rr.slice(1).map(r => r.map(p => en(new THREE.Vector3(p[0], 0, p[1])))) });
        }
      }
    } catch (e) { console.warn('road tile', x, y, e); }
    roadsReady++;
  }));
  if (pos.length) groundGroup.add(meshFromTris(pos, paverMat, 2.0, .03));
  buildRoadMapCanvas();
}
// 지도용 도로 레이어(한 번만 그림)
const roadCanvas = document.createElement('canvas');
const RC = { e0: 0, n0: 0, mpp: 1.25 };
function buildRoadMapCanvas() {
  const a = en(geo(33.6030, 130.3880)), b = en(geo(33.5795, 130.4300));
  RC.e0 = a[0]; RC.n0 = a[1];
  roadCanvas.width = Math.ceil((b[0] - a[0]) / RC.mpp); roadCanvas.height = Math.ceil((a[1] - b[1]) / RC.mpp);
  const g = roadCanvas.getContext('2d');
  g.fillStyle = 'rgba(232,230,224,.92)';
  const tp = ([e, n]) => [(e - RC.e0) / RC.mpp, (RC.n0 - n) / RC.mpp];
  for (const p of roadPolys) {
    g.beginPath();
    for (const ring of [p.outer, ...p.holes]) { ring.forEach((q, i) => { const [x, y] = tp(q); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); }
    g.fill('evenodd');
  }
  RC.ready = true;
}
// 강·건물 (GSI 벡터타일): 수면 메쉬 + 옹벽 + 마스크
const waterPolys = [], waterRings = [], bldgRings = [];
const WM = { mpp: 2.5, w: 0, h: 0, data: null, e0: 0, n0: 0 };
async function loadWater() {
  try {
    const L = await vtLibs();
    const z = 16, jobs = [];
    for (let x = Math.floor(lon2x(130.3880, z)); x <= Math.floor(lon2x(130.4300, z)); x++) for (let y = Math.floor(lat2y(33.6030, z)); y <= Math.floor(lat2y(33.5795, z)); y++) jobs.push([x, y]);
    await Promise.all(jobs.map(async ([x, y]) => {
      try {
        const vt = new L.VectorTile(new L.Pbf(await (await fetch(`https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/${z}/${x}/${y}.pbf`)).arrayBuffer()));
        const W = vt.layers.waterarea; if (W) for (let i = 0; i < W.length; i++) { const f = W.feature(i); if (f.type !== 3) continue; for (const rings of groupPolys(featRings(f, x, y, z))) { waterRings.push(rings); waterPolys.push(rings.map(r => r.map(p => en(new THREE.Vector3(p[0], 0, p[1]))))); } }
        const B = vt.layers.building; if (B) for (let i = 0; i < B.length; i++) { const f = B.feature(i); if (f.type !== 3) continue; for (const rings of groupPolys(featRings(f, x, y, z))) bldgRings.push(rings[0].map(p => en(new THREE.Vector3(p[0], 0, p[1])))); }
      } catch (e) {}
    }));
  } catch (e) { console.warn('water', e); }
}
function buildWaterMask() {
  const a = en(geo(33.6030, 130.3880)), b = en(geo(33.5795, 130.4300));
  WM.e0 = a[0]; WM.n0 = a[1];
  WM.w = Math.ceil((b[0] - a[0]) / WM.mpp); WM.h = Math.ceil((a[1] - b[1]) / WM.mpp);
  const c = document.createElement('canvas'); c.width = WM.w; c.height = WM.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  const tp = ([e, n]) => [(e - WM.e0) / WM.mpp, (WM.n0 - n) / WM.mpp];
  const fillRings = rings => { g.beginPath(); for (const ring of rings) { ring.forEach((q, i) => { const [x, y] = tp(q); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); } g.fill('evenodd'); };
  // 채널별: R=물, G=도로부지, B=건물
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = '#f00'; for (const p of waterPolys) fillRings(p);
  g.fillStyle = '#0f0'; for (const p of roadPolys) fillRings([p.outer, ...p.holes]);
  g.fillStyle = '#00f'; for (const r of bldgRings) fillRings([r]);
  const d = g.getImageData(0, 0, WM.w, WM.h).data;
  const n = WM.w * WM.h;
  LM = { data: new Uint8Array(n), w: WM.w, h: WM.h, e0: WM.e0, n0: WM.n0, mpp: WM.mpp };
  let m = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const w = d[i * 4] > 128, r = d[i * 4 + 1] > 128, bd = d[i * 4 + 2] > 128; LM.data[i] = (w ? 1 : 0) | (r ? 2 : 0) | (bd ? 4 : 0); m[i] = w && !r ? 1 : 0; }
  // 작은 연못·분수 같은 점은 제거 (3x3 침식 → 팽창 2회)
  const morph = (src, erode) => { const o = new Uint8Array(src.length), W = WM.w, H = WM.h;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let a = erode ? 1 : 0;
      for (let dy = -1; dy <= 1 && (erode ? a : !a); dy++) for (let dx = -1; dx <= 1; dx++) { const v = src[(y + dy) * W + x + dx]; if (erode && !v) { a = 0; break; } if (!erode && v) { a = 1; break; } }
      o[y * W + x] = a; } return o; };
  m = morph(morph(m, true), true); m = morph(morph(m, false), false);
  WM.data = m;
}
function isWater(x, z) {
  if (!WM.data) return false;
  const [e, n] = en(new THREE.Vector3(x, 0, z));
  const px = Math.floor((e - WM.e0) / WM.mpp), py = Math.floor((WM.n0 - n) / WM.mpp);
  if (px < 0 || py < 0 || px >= WM.w || py >= WM.h) return false;
  return WM.data[py * WM.w + px] === 1;
}
function buildWaterMeshes() {
  if (!waterRings.length) return;
  const surf = [], wall = [], wn = [];
  const EXT = 4096;
  for (const rings of waterRings) {
    surf.push(...triPoly(rings.map(r => r.map(p => [p[0], p[1]]))));
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const onB = (a[2] <= 0 && b[2] <= 0) || (a[2] >= EXT && b[2] >= EXT) || (a[3] <= 0 && b[3] <= 0) || (a[3] >= EXT && b[3] >= EXT);
      if (onB) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
      let nx = -dz / l, nz = dx / l; // 물 쪽을 향하도록 아래에서 보정
      const mx = (a[0] + b[0]) / 2 + nx * .8, mz = (a[1] + b[1]) / 2 + nz * .8;
      if (!pointInRing(mx, mz, r.map(p => [p[0], p[1]]))) { nx = -nx; nz = -nz; }
      const top = .02, bot = -2.6;
      wall.push(a[0], top, a[1], a[0], bot, a[1], b[0], bot, b[1], a[0], top, a[1], b[0], bot, b[1], b[0], top, b[1]);
      for (let k = 0; k < 6; k++) wn.push(nx, 0, nz);
    }
  }
  const sm = meshFromTris(surf, waterMat, 0, -1.7); sm.receiveShadow = true; sm.userData.kind = 'water'; cityGroup.add(sm);
  const st = meshFromTris(surf, stencilMat, 0, .0); st.renderOrder = -2; st.receiveShadow = false; st.userData.kind = 'water'; cityGroup.add(st);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(wn, 3));
  const uv = []; for (let i = 0; i < wall.length; i += 3) uv.push((wall[i] + wall[i + 2]) / 3, wall[i + 1] / 3); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const wm = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: TEX.concrete, color: 0x9d9a93, roughness: .95, side: THREE.DoubleSide })); wm.receiveShadow = true; wm.userData.kind = 'water'; cityGroup.add(wm);
}
Promise.all([loadRoads(), loadWater()]).then(() => { buildWaterMask(); buildWaterMeshes(); return buildWorld(true); }).then(() => { if (google.tiles) setGoogle(google.on); return buildShopSigns(); }).catch(e => console.warn('signs', e)).catch(e => { console.error('world', e); world.ready = true; });


// ------------------------------------------------------------ car
function makeCar() {
  const car = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xe9e6df, roughness: .32, metalness: .35, clearcoat: 1, clearcoatRoughness: .08 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: .6 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1218, roughness: .05, metalness: .2, transmission: 0, opacity: .92, transparent: true });
  // body: side profile extrude (length along Z)
  const s = new THREE.Shape();
  s.moveTo(-2.2, .32); s.lineTo(2.15, .32); s.quadraticCurveTo(2.3, .34, 2.28, .62); s.lineTo(2.18, .86);
  s.quadraticCurveTo(1.6, .98, 1.0, 1.0); s.lineTo(-1.7, 1.02); s.quadraticCurveTo(-2.22, 1.0, -2.24, .7); s.lineTo(-2.2, .32);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 1.78, bevelEnabled: true, bevelSize: .06, bevelThickness: .08, bevelSegments: 3, curveSegments: 10 }), paint);
  body.geometry.translate(0, 0, -.89); body.rotation.y = -Math.PI / 2; body.castShadow = true;
  car.add(body);
  const c = new THREE.Shape();
  c.moveTo(-1.45, 0); c.lineTo(.95, 0); c.quadraticCurveTo(.55, .5, .2, .52); c.lineTo(-1.05, .52); c.quadraticCurveTo(-1.35, .48, -1.45, 0);
  const cabin = new THREE.Mesh(new THREE.ExtrudeGeometry(c, { depth: 1.5, bevelEnabled: true, bevelSize: .04, bevelThickness: .05, bevelSegments: 2 }), glass);
  cabin.geometry.translate(0, 0, -.75); cabin.rotation.y = -Math.PI / 2; cabin.position.y = 1.0; cabin.castShadow = true;
  car.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.42, .05, 1.3), paint); roof.position.set(0, 1.535, -.3); car.add(roof);
  const wheelG = new THREE.CylinderGeometry(.36, .36, .26, 24).rotateZ(Math.PI / 2);
  const rimM = new THREE.MeshStandardMaterial({ color: 0x8d9096, metalness: .9, roughness: .3 });
  car.wheels = [];
  for (const [x, z] of [[.86, 1.42], [-.86, 1.42], [.86, -1.38], [-.86, -1.38]]) {
    const w = new THREE.Group();
    const tire = new THREE.Mesh(wheelG, dark); tire.castShadow = true;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(.24, .24, .27, 12).rotateZ(Math.PI / 2), rimM);
    w.add(tire, rim); w.position.set(x, .36, z); car.add(w); car.wheels.push(w);
  }
  const lightM = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dc, emissiveIntensity: 1.2 });
  const tailM = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1a1a, emissiveIntensity: .8 });
  for (const x of [.62, -.62]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(.42, .08, .05), lightM); h.position.set(x, .78, 2.31); car.add(h);
    const t = new THREE.Mesh(new THREE.BoxGeometry(.5, .07, .05), tailM); t.position.set(x, .86, -2.31); car.add(t);
  }
  car.tailM = tailM; car.lightM = lightM;
  { // 번호판(일본식) · 사이드미러 · 범퍼
    const pc = document.createElement('canvas'); pc.width = 256; pc.height = 128; const g = pc.getContext('2d');
    g.fillStyle = '#f4f4ee'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#2f6b3a'; g.lineWidth = 6; g.strokeRect(4, 4, 248, 120);
    g.fillStyle = '#2f6b3a'; g.font = '700 30px "Hiragino Sans","Noto Sans JP",sans-serif'; g.textAlign = 'center'; g.fillText('福岡 500', 128, 42);
    g.font = '700 26px "Hiragino Sans","Noto Sans JP",sans-serif'; g.fillText('さ', 34, 98); g.font = '800 62px "Hiragino Sans",sans-serif'; g.fillText('21-10', 146, 108);
    const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace;
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(.33, .165), new THREE.MeshStandardMaterial({ map: pt, roughness: .5 }));
    plate.position.set(0, .52, -2.335); plate.rotation.y = Math.PI; car.add(plate);
    const plateF = plate.clone(); plateF.position.set(0, .45, 2.37); plateF.rotation.y = 0; car.add(plateF);
    const trim = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: .7 });
    const bR = new THREE.Mesh(new THREE.BoxGeometry(1.86, .22, .12), trim); bR.position.set(0, .42, -2.28); car.add(bR);
    const bF = new THREE.Mesh(new THREE.BoxGeometry(1.86, .22, .12), trim); bF.position.set(0, .36, 2.3); car.add(bF);
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.0, .16, .04), trim); grille.position.set(0, .62, 2.33); car.add(grille);
    for (const x of [1.0, -1.0]) { const mr = new THREE.Mesh(new THREE.BoxGeometry(.22, .13, .1), paint); mr.position.set(x, 1.08, .78); car.add(mr); const sk = new THREE.Mesh(new THREE.BoxGeometry(.06, .06, 4.2), trim); sk.position.set(x * .93, .36, 0); car.add(sk); }
  }
  const hl = new THREE.SpotLight(0xfff1d6, 0, 55, .42, .85, 1.4); hl.position.set(0, .8, 2.2); hl.target.position.set(0, -.6, 16);
  car.add(hl, hl.target); car.headlight = hl;
  const sc = document.createElement('canvas'); sc.width = 64; sc.height = 128; { const g = sc.getContext('2d'); const gr = g.createRadialGradient(32, 64, 4, 32, 64, 62); gr.addColorStop(0, 'rgba(0,0,0,.85)'); gr.addColorStop(.6, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.save(); g.scale(1, 1); g.fillRect(0, 0, 64, 128); g.restore(); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 5.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), color: 0xffffff, transparent: true, opacity: .7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8 }));
  shadow.position.y = .03; car.add(shadow);
  return car;
}
const car = makeCar();
try { buildPlayerCar(); } catch (e) { console.warn('player car', e); }
car.visible = false;
scene.add(car);

const state = { x: 0, z: 0, heading: 0, speed: 0, steer: 0, gear: 1, driving: false, panel: null, map: false, menu: false, cam: 0, target: null, lastSafe: null, stopT: 0, insideZone: null, dismissed: new Set(), fading: false, entering: null, arriving: null, archive: false, about: false, cover: false, areaName: '' };
const keys = {};

// ------------------------------------------------------------ POI markers: 건물 둘레의 파란 주차 안내선(방문 구역). 이름표는 화면 위 공간 라벨로 그린다(아래 spatial)
const poiGroup = new THREE.Group(); scene.add(poiGroup);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x0068B2, transparent: true, opacity: .94, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 });
const ringEdge = new THREE.MeshBasicMaterial({ color: 0xF2F2EF, transparent: true, opacity: .9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -11, polygonOffsetUnits: -11 });
for (const p of POIS) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.RingGeometry(p.r - .9, p.r, 96).rotateX(-Math.PI / 2), ringMat); ring.position.y = .15; g.add(ring);
  const edge = new THREE.Mesh(new THREE.RingGeometry(p.r, p.r + .16, 96).rotateX(-Math.PI / 2), ringEdge); edge.position.y = .15; g.add(edge);
  g.position.copy(p.pos); p.marker = g; poiGroup.add(g);
}
{ const LMSTYLE = {}; /* 예전 임시 처리(장소 핀 중심 원 안의 PLATEAU 건물에 외벽 무늬를 덮어씌움: 솔라리아·미츠코시·하카타좌·리버레인·JR하카타시티·KITTE) 제거 — 원이 건물 외곽과 무관해 건물 일부·옆 건물·지붕까지 동그랗게 칠해졌음 */ // 구시다는 직접 모델링 → 주변 건물 붉은 틴트 제거
  let i = 0; for (const id in LMSTYLE) { const p = POIS.find(q => q.id === id); if (p && i < 12) lmStyles.value[i++].set(p.pos.x, p.pos.z, LMSTYLE[id][1], LMSTYLE[id][0]); } }

// ------------------------------------------------------------ environment presets
const TIMES = [
  { name:'MORNING', clock:'07:30', top:0x7fa6d6, mid:0xe7d9c7, bot:0x9aa3a8, fog:0xd9d6cf, hemi:[0xe8eef5, 0x6a6256, 1.45], sun:[0xffe2c0, 2.4], el:14, az:100, exp:1.08, night:0 },
  { name:'DAY', clock:'12:40', top:0x3f74c4, mid:0xbfd3e6, bot:0x9aa3a8, fog:0xc9d6e2, hemi:[0xe3edf8, 0x6a6256, 1.7], sun:[0xfffaf0, 2.8], el:58, az:160, exp:1.1, night:0 },
  { name:'SUNSET', clock:'17:20', top:0x34507f, mid:0xe7a982, bot:0x6d6262, fog:0xb9a39a, hemi:[0xd9cfd0, 0x4a4450, 1.3], sun:[0xffa868, 2.3], el:9, az:250, exp:1.05, night:.35 },
  { name:'NIGHT', clock:'21:10', top:0x070a14, mid:0x2a3350, bot:0x1a1d2a, fog:0x141826, hemi:[0x5a6a92, 0x2a2420, 1.15], sun:[0x9fb4ff, .45], el:40, az:200, exp:1.0, night:1 },
];
const WX = [{ name:'CLEAR', fogMul:1, dim:1 }, { name:'CLOUDY', fogMul:.55, dim:.72 }, { name:'RAIN', fogMul:.35, dim:.55 }];
const TLBL = ['MORNING', 'DAYLIGHT', 'GOLDEN HOUR', 'AFTER DARK'], WLBL = ['CLEAR', 'OVERCAST', 'RAIN'];
let timeIdx = 1, wxIdx = 0;
const cur = { night: 0 };
function sunDirFrom(el, az) { const e = el * D2R, a = az * D2R; return new THREE.Vector3().addScaledVector(E_DIR, Math.sin(a) * Math.cos(e)).addScaledVector(N_DIR, Math.cos(a) * Math.cos(e)).add(new THREE.Vector3(0, Math.sin(e), 0)).normalize(); }
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene();
envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), sky.material));
let envRT = null;
function applyEnv() {
  const t = TIMES[timeIdx], w = WX[wxIdx];
  const grey = new THREE.Color(0x8a9097);
  const mixW = c => new THREE.Color(c).lerp(grey.clone().multiplyScalar(t.night ? .25 : 1), 1 - w.dim);
  skyUniforms.top.value.copy(mixW(t.top)); skyUniforms.mid.value.copy(mixW(t.mid)); skyUniforms.bot.value.copy(mixW(t.bot));
  const sd = sunDirFrom(t.el, t.az);
  skyUniforms.cloudAmt.value = [.42, .72, .9][wxIdx]; skyUniforms.cloudCol.value.copy(t.night ? new THREE.Color(0x262b38) : new THREE.Color(t.sun[0]).lerp(new THREE.Color(0xffffff), .6).multiplyScalar(w.dim * (timeIdx === 2 ? .95 : 1.02)));
  skyUniforms.sunDir.value.copy(sd); skyUniforms.sunCol.value.set(t.sun[0]).multiplyScalar(t.night ? 0 : w.dim * w.dim);
  scene.fog.color.copy(mixW(t.fog));
  scene.fog.near = 500 * w.fogMul; scene.fog.far = (t.night ? 1800 : 2800) * w.fogMul; cur.fogN = scene.fog.near; cur.fogF = scene.fog.far;
  hemi.color.set(t.hemi[0]); hemi.groundColor.set(t.hemi[1]); hemi.intensity = t.hemi[2] * (0.75 + .25 * w.dim);
  sun.color.set(t.sun[0]); sun.intensity = t.sun[1] * w.dim * w.dim;
  sun.userData.dir = sd;
  renderer.toneMappingExposure = t.exp;
  cur.night = t.night;
  car.headlight.intensity = t.night > .5 ? 160 : (t.night > 0 || wxIdx === 2 ? 60 : 0);
  car.lightM.emissiveIntensity = t.night > 0 ? 3 : 1.2;
  car.tailM.emissiveIntensity = t.night > 0 ? 2.2 : .8;
  rain.visible = wxIdx === 2;
  $('envTime').textContent = TLBL[timeIdx]; $('envWx').textContent = WLBL[wxIdx]; $('envClock').textContent = t.clock;
  document.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('on', +b.dataset.time === timeIdx)); // 메인 화면과 설정 양쪽의 선택 표시
  document.querySelectorAll('[data-wx]').forEach(b => b.classList.toggle('on', +b.dataset.wx === wxIdx));
  facadeUniforms.uNight.value = t.night;
  hemi.intensity *= .62;
  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(envScene, 0, .1, 100); scene.environment = envRT.texture;
  scene.environmentIntensity = t.night ? .35 : .85;
  world.wetU.value = wxIdx === 2 ? 1 : 0;
  if (world.lampsMat) world.lampsMat.emissiveIntensity = t.night > .5 ? 2.5 : t.night > 0 ? 1.2 : 0;
  if (world.vendFront) world.vendFront.emissiveIntensity = t.night ? 1.1 : .15;
  if (world.lanternMat) world.lanternMat.emissiveIntensity = t.night ? 3 : .3;
  if (world.signMats) world.signMats.forEach(m => m.emissiveIntensity = t.night ? 1.1 : (m.userData.dayEI ?? .05));
  if (world.canalNight) world.canalNight.forEach(m => m.emissiveIntensity = t.night > .5 ? 1.1 : t.night > 0 ? .5 : 0);
  if (world.acrosNight) world.acrosNight.forEach(m => m.emissiveIntensity = t.night > .5 ? 1.0 : t.night > 0 ? .45 : 0);
  if (world.heroNight) world.heroNight.forEach(m => m.emissiveIntensity = t.night > .5 ? 1.0 : t.night > 0 ? .45 : 0);
  if (world.sfMats) world.sfMats.forEach(([m, d, n]) => m.emissiveIntensity = t.night ? n : d);
  if (world.carLightMats) world.carLightMats.forEach(m => m.emissiveIntensity = t.night ? 1.6 : 0);
  if (world.sfWinMat) world.sfWinMat.uniforms.uNight.value = t.night ? 1 : 0;
  if (world.oneMat) world.oneMat.emissiveIntensity = t.night ? 1 : 0;
  if (world.hakMat) world.hakMat.emissiveIntensity = t.night ? 1 : 0;
  if (world.hakGlass) world.hakGlass.emissiveIntensity = t.night ? 1 : 0;
  if (world.hakDia) world.hakDia.emissiveIntensity = t.night ? 1 : 0;
  if (world.hakShop) world.hakShop.emissiveIntensity = t.night ? 1 : 0;
  if (world.kushidaLight) world.kushidaLight.intensity = t.night ? 8 : 0;
  if (typeof google !== 'undefined') google.mats.forEach(m => m.color.copy(googleColor()));
  if (traffic.tailMat) { traffic.tailMat.color.set(t.night ? 0xff2a1a : 0x8a1010); traffic.headMat.color.set(t.night ? 0xfff6e0 : 0xd8d6cf); }
}
// 야간: 건물 텍스처를 어둡게 하고 창문 불빛처럼 따뜻한 자체발광을 섞는다
function applyNightToMesh(o) {
  const ms = Array.isArray(o.material) ? o.material : [o.material];
  for (const m of ms) {
    if (!m || !m.userData) continue;
    if (!m.userData.nightPatched && m.map) {
      m.userData.nightPatched = true;
      m.onBeforeCompile = sh => {
        sh.uniforms.uNight = { value: cur.night };
        m.userData.shader = sh;
        sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          #ifdef USE_MAP
          { vec4 tc = texture2D( map, vMapUv ); float lum = dot(tc.rgb, vec3(.299,.587,.114));
            float win = smoothstep(.45,.75,lum) * step(.5, fract(vMapUv.y*37.)) ;
            totalEmissiveRadiance += uNight * (vec3(1.,.72,.42) * win * 1.6 + vec3(.05,.06,.09) * lum); }
          #endif`).replace('void main() {', 'uniform float uNight;\nvoid main() {');
      };
      m.needsUpdate = true;
    }
    if (m.userData.shader) m.userData.shader.uniforms.uNight.value = cur.night;
  }
}
function applyNightToScene(s) { s.traverse(o => { if (o.isMesh) applyNightToMesh(o); }); }

// rain
const rain = (() => {
  const n = 5000, pos = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) { const x = (Math.random() - .5) * 120, y = Math.random() * 60, z = (Math.random() - .5) * 120; pos.set([x, y, z, x + .08, y - 1.1, z], i * 6); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaeb8c4, transparent: true, opacity: .35, fog: false }));
  l.visible = false; l.frustumCulled = false; scene.add(l); return l;
})();

// ------------------------------------------------------------ audio (엔진음)
let audio = null, soundOn = true;
function initAudio() {
  if (audio) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = -1200; f.type = 'lowpass'; f.frequency.value = 420; g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(ctx.destination); o1.start(); o2.start();
    audio = { ctx, o1, o2, f, g };
  } catch (e) {}
}
function updateAudio(throttle) {
  if (!audio) return;
  const v = Math.abs(state.speed), t = audio.ctx.currentTime;
  const rpm = 38 + v * 4.2 + throttle * 18;
  audio.o1.frequency.setTargetAtTime(rpm, t, .08); audio.o2.frequency.setTargetAtTime(rpm, t, .08);
  audio.f.frequency.setTargetAtTime(300 + v * 25 + throttle * 500, t, .1);
  audio.g.gain.setTargetAtTime(soundOn && state.driving && !state.menu ? .035 + throttle * .03 : 0, t, .15);
}

// ------------------------------------------------------------ collision helpers
const ray = new THREE.Raycaster(); ray.firstHitOnly = true;
const tileGroups = tilesets.map(t => t.group);
const DOWN = new THREE.Vector3(0, -1, 0);
function castHit(origin, dir, far) {
  ray.set(origin, dir); ray.far = far; ray.near = 0;
  ray.firstHitOnly = false; const h = ray.intersectObjects(tileGroups, true); ray.firstHitOnly = true;
  for (const q of h) if (!inUnderpass(q.point.x, q.point.y, q.point.z)) return q; // 통로로 뚫은 부분은 통과
  return null;
}
function insideBuilding(x, z) {
  const h = castHit(new THREE.Vector3(x, groundY + 400, z), DOWN, 398.5);
  return !!h;
}
function findSpawn(lat, lon) {
  const p = geo(lat, lon);
  for (let r = 0; r < 120; r += 4) for (let a = 0; a < 16; a++) {
    const x = p.x + Math.cos(a / 16 * Math.PI * 2) * r, z = p.z + Math.sin(a / 16 * Math.PI * 2) * r;
    if (!insideBuilding(x, z)) return { x, z };
    if (r === 0) break;
  }
  return { x: p.x, z: p.z };
}
function inBounds(x, z, pad = 0) {
  const ll = toLatLon(new THREE.Vector3(x, 0, z));
  const mLat = pad / 111000, mLon = pad / (111000 * Math.cos(ORIGIN.lat * D2R));
  return ll.lat > BOUNDS.s - mLat && ll.lat < BOUNDS.n + mLat && ll.lon > BOUNDS.w - mLon && ll.lon < BOUNDS.e + mLon;
}

// ------------------------------------------------------------ input
const CODEMAP = { KeyW:'w', KeyA:'a', KeyS:'s', KeyD:'d', KeyC:'c', KeyM:'m', KeyT:'t', KeyR:'r', KeyG:'g', KeyV:'v', KeyH:'h', KeyQ:'q', KeyE:'e', KeyF:'f', Space:' ', ShiftLeft:'shift', ShiftRight:'shift', Escape:'escape', Enter:'enter', ArrowUp:'arrowup', ArrowDown:'arrowdown', ArrowLeft:'arrowleft', ArrowRight:'arrowright' };
const keyOf = e => CODEMAP[e.code] || (e.key || '').toLowerCase();
addEventListener('keydown', e => {
  const k = keyOf(e);
  if (!state.panel && !state.archive && ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault(); // 장소 페이지·아카이브에서는 방향키·스페이스로 스크롤
  keys[k] = true;
  if (state.entering || state.arriving) return;
  if (state.archive) { if (k === 'escape') closeArchive(); return; }
  if (state.about) { if (k === 'escape') toggleAbout(false); return; }
  // 지도: 운전 중·항공뷰 어디서든 M으로 열고 닫기, ESC로 닫기
  if (state.map && (k === 'm' || k === 'escape')) { toggleMap(false); return; }
  if (state.menu && k === 'escape') { toggleMenu(false); return; }
  if (k === 'm' && fly.on && !state.menu && !state.panel) { toggleMap(true); return; }
  if (fly.on) { if (k === 'enter') flyToDrive(); else if (k === 't' && !state.menu && !state.map) { timeIdx = (timeIdx + 1) % 4; applyEnv(); } else if (k === 'h') document.body.classList.toggle('hudoff'); else if (k === 'escape') toggleMenu(true); return; } // 항공뷰에서도 T로 시간대 전환
  if (!state.driving) return;
  if (state.panel) { if (k === 'escape' || k === 'enter') closePanel(); return; }
  if (k === 'escape') { toggleMenu(true); return; }
  if (state.menu || state.map) return;
  if (k === 'v') { startFly(new THREE.Vector3(state.x, 0, state.z)); return; }
  if (k === 'h') document.body.classList.toggle('hudoff');
  if (k === 'c') state.cam = (state.cam + 1) % 3;
  if (k === 'm') toggleMap(true);
  if (k === 't') { timeIdx = (timeIdx + 1) % 4; applyEnv(); }
  if (k === 'r') resetCar();
  if (k === 'g' && google.tiles) { setGoogle(!google.on); toast(google.on ? '실사 모드 (Google 3D)' : '일러스트 모드 (PLATEAU)'); }
});
addEventListener('keyup', e => { keys[keyOf(e)] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// ------------------------------------------------------------ title camera / start
let titleT = 0, startT = -1;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), titleLook = new THREE.Vector3();
function titleCamera(dt) {
  titleT += dt * 0.035;
  const c = geo(33.5912, 130.4068);
  camera.position.set(c.x + Math.cos(titleT) * 420, groundY + 210, c.z + Math.sin(titleT) * 420);
  titleLook.set(c.x, groundY + 30, c.z); camera.lookAt(titleLook);
}
function setLoad(p, txt) { $('loadbar').firstElementChild.style.width = (p * 100).toFixed(0) + '%'; $('loadtxt').textContent = txt; }

// 메인 화면 등장: 도시가 보이기 시작하면 글자·버튼 전체가 한 번에 함께 나타남
let ready = false, revealed = false;
function reveal() { if (revealed) return; revealed = true; const b = document.body.classList; b.add('r1'); setTimeout(() => b.add('r2'), 600); }
function checkReady() {
  const gp = (roadsTotal ? roadsReady / roadsTotal : 0) * .5 + (world.ready ? .5 : 0);
  const p = Math.min(1, gp * .5 + Math.min(colliders.length / 300, 1) * .5);
  if (!revealed && (colliders.length > 24 || world.ready || performance.now() > 7000)) reveal();
  if (!ready) setLoad(p, `PLATEAU 3D 건물 ${colliders.length.toLocaleString()} 블록 — 도로·신호·가로수 ${world.ready ? '완료' : '생성 중'}`);
  if (!ready && world.ready && colliders.length > 150) {
    ready = true; setLoad(1, `READY — ${POIS.length} PLACES`); precompileAll(); document.body.classList.add('ready');
    $('btnStart').disabled = false; $('btnFly').disabled = false; $('startLbl').textContent = 'Enter the city'; $('startSub').textContent = 'Drive — Tenjin, Watanabe-dori';
  }
}
function leaveTitle() { reveal(); document.body.classList.add('leaving'); setTimeout(() => { $('title').classList.add('hidden'); $('veil').classList.add('hidden'); }, 850); }
function sessionStart() { if (log.started) return; log.started = true; if (!log.first) log.first = Date.now(); logEvent('start'); logBreak(); }

// 도시 진입: 항공 시점 카메라가 같은 장면 안에서 끊김 없이 차 뒤까지 내려온다(검은 화면·장면 전환 없음)
// 경로 = 지금 카메라 위치 → 차 뒤 상공(모든 지붕보다 높은 122m) → 약 50도로 내려앉음 → 주행 시점.
// 출발 지점 뒤쪽은 길이 휘어 있어 낮게 길게 접근하면 직접 모델링한 건물을 스침 → 가파른 하강 통로를 씀(8개 방향에서 장면 전체와 충돌 검사해 통과 확인). 그래도 PLATEAU 건물에 걸리면 통로를 들어 올린다
function entryCurve(p0, p3, fwd, base, lift) {
  const up = (d, h) => base.clone().addScaledVector(fwd, -d).add(new THREE.Vector3(0, h, 0));
  return new THREE.CatmullRomCurve3([p0.clone(), up(95, 122 * lift), up(40, 44 * lift), up(14, 9 + (lift - 1) * 6), p3.clone()], false, 'centripetal');
}
function entryBlocked(curve) {
  const N = 72, a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), top = new THREE.Vector3();
  curve.getPointAt(0, a);
  for (let i = 1; i <= N; i++) { curve.getPointAt(i / N, b);
    top.set(b.x, groundY + 420, b.z); const far = groundY + 420 - b.y + 2.5; if (far > 0 && castHit(top, DOWN, far)) return true; // 지붕 아래
    d.copy(b).sub(a); const len = d.length(); if (len > .01 && castHit(a, d.normalize(), len)) return true; // 벽 통과
    a.copy(b); }
  return false;
}
function startDriving(instant) {
  if (state.driving || state.entering) return;
  initAudio(); if (audio && audio.ctx.state === 'suspended') audio.ctx.resume();
  calibrateGround();
  const sp = findSpawn(33.5899, 130.3994);
  state.x = sp.x; state.z = sp.z;
  // 북쪽(와타나베도리를 따라 텐진 교차로 방향)
  state.heading = Math.atan2(N_DIR.x, N_DIR.z);
  state.speed = 0; state.lastSafe = { x: state.x, z: state.z, h: state.heading };
  car.position.set(state.x, groundY + .08, state.z); car.rotation.set(0, state.heading, 0); car.visible = true;
  leaveTitle(); sessionStart();
  if (instant === true) { enterDone(true); return; }
  const fwd = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading)), base = new THREE.Vector3(state.x, groundY, state.z);
  const p3 = base.clone().addScaledVector(fwd, -6.2).add(new THREE.Vector3(0, 1.95, 0)), l3 = base.clone().addScaledVector(fwd, 8).add(new THREE.Vector3(0, 1.25, 0));
  let lift = 1, curve = entryCurve(camera.position, p3, fwd, base, lift);
  for (let i = 0; i < 5 && entryBlocked(curve); i++) { lift *= 1.28; curve = entryCurve(camera.position, p3, fwd, base, lift); }
  state.entering = { t: 0, dur: THREE.MathUtils.clamp(3.2 + curve.getLength() / 1600, 3.4, 4), curve, l0: titleLook.clone(), l3, fov0: camera.fov, lift };
}
function updateEntry(dt) {
  const E = state.entering, now = performance.now(); E.t = Math.min(1, E.t + Math.min((now - (E.last || now)) / 1000, .12) / E.dur); E.last = now; // 화면이 느려도 진입 시간이 늘어지지 않게 실제 시간 기준
  const e = E.t * E.t * (3 - 2 * E.t), u = 1 - Math.pow(1 - e, 2.2); // 출발은 부드럽게, 차 뒤에서는 길게 감속
  E.curve.getPointAt(u, camera.position);
  const lk = Math.min(1, E.t * 1.7), le = lk * lk * (3 - 2 * lk); // 시선은 먼저 차를 찾는다
  camLook.copy(E.l0).lerp(E.l3, le); camera.lookAt(camLook);
  camera.fov = THREE.MathUtils.lerp(E.fov0, 58, e); camera.updateProjectionMatrix();
  if (E.t >= 1) { state.entering = null; enterDone(false); }
}
function enterDone(instant) {
  state.driving = true; camPos.copy(camera.position); startT = instant ? 0 : -1;
  $('hud').classList.add('on');
  setTimeout(() => { $('hint').style.opacity = 0; }, 11000);
  log.sessionStart = performance.now();
}
$('btnStart').onclick = () => startDriving();

function roadSnap(x0, z0) { // 가장 가까운 차도 위 차선(좌측통행)으로
  const W = traffic.ways; if (!W) return null; let best = null, bd = 1e12;
  for (const w of W) { if (!w || w.r.hw < 2.5) continue; const p = w.p;
    for (let i = 1; i < p.length; i++) { const ax = p[i - 1][0], az = p[i - 1][1], dx = p[i][0] - ax, dz = p[i][1] - az, L2 = dx * dx + dz * dz; if (L2 < 1) continue;
      const t = Math.max(.05, Math.min(.95, ((x0 - ax) * dx + (z0 - az) * dz) / L2)); const px = ax + dx * t, pz = az + dz * t; const d = (px - x0) ** 2 + (pz - z0) ** 2;
      if (d < bd) { bd = d; const L = Math.sqrt(L2), ux = dx / L, uz = dz / L, off = w.r.o ? 0 : w.r.hw * .42; best = { x: px + uz * off, z: pz - ux * off, h: Math.atan2(ux, uz) }; } } }
  return best;
}
// ── 조작 모드: ① 운전 중 마우스 드래그로 차 주변 360° 둘러보기(휠: 거리) ② 항공뷰 자유 탐색(드래그 이동·우클릭/Shift 드래그 회전·휠 확대) ③ 시작 화면 차량 선택
const orbit = { yaw: 0, pitch: 0, zoom: 1, drag: false, idle: 9, lx: 0, ly: 0, btn: 0 };
const fly = { on: false, tx: 0, tz: 0, dist: 520, yaw: .6, pitch: .95, drag: false, btn: 0, lx: 0, ly: 0, pinch: 0, vel: [0, 0] };
let playerCarKey = (() => { try { return localStorage.getItem('cc_car') || 'prius'; } catch (e) { return 'prius'; } })();
const CAR_CHOICES = [['prius', 'PRIUS', '프리우스 · ハイブリッド'], ['taxi', 'JPN TAXI', '재팬 택시 · タクシー'], ['crown', 'CROWN', '크라운 · セダン'], ['kei', 'KEI CAR', '경차 · 軽自動車'], ['van', 'VAN', '밴 · ワンボックス']];
{ const cv = renderer.domElement; cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    if (fly.on) { fly.drag = true; fly.btn = (e.button === 2 || e.shiftKey) ? 2 : 0; fly.lx = e.clientX; fly.ly = e.clientY; cv.setPointerCapture(e.pointerId); return; }
    if (!state.driving || state.menu || state.map || state.panel || state.arriving || state.archive || state.about) return;
    orbit.drag = true; orbit.lx = e.clientX; orbit.ly = e.clientY; orbit.idle = 0; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (fly.on && fly.drag) { const dx = e.clientX - fly.lx, dy = e.clientY - fly.ly; fly.lx = e.clientX; fly.ly = e.clientY;
      if (fly.btn === 2) { fly.yaw -= dx * .005; fly.pitch = THREE.MathUtils.clamp(fly.pitch + dy * .004, .18, 1.5); }
      else { const k = fly.dist * 1.15 / innerHeight, cy = Math.cos(fly.yaw), sy = Math.sin(fly.yaw); // 화면 기준 이동(지면 위 평행이동)
        const mx = (-dx * cy - dy * sy / Math.max(.35, Math.sin(fly.pitch))) * k, mz = (dx * sy - dy * cy / Math.max(.35, Math.sin(fly.pitch))) * k; fly.tx += mx; fly.tz += mz; fly.vel = [mx, mz]; }
      return; }
    if (!orbit.drag) return; const dx = e.clientX - orbit.lx, dy = e.clientY - orbit.ly; orbit.lx = e.clientX; orbit.ly = e.clientY;
    orbit.yaw -= dx * .006; orbit.pitch = THREE.MathUtils.clamp(orbit.pitch + dy * .004, -.22, 1.1); orbit.idle = 0; });
  const up = e => { if (fly.drag) { fly.drag = false; } if (orbit.drag) { orbit.drag = false; cv.style.cursor = ''; } try { cv.releasePointerCapture(e.pointerId); } catch (_) {} };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { if (fly.on) { e.preventDefault(); fly.dist = THREE.MathUtils.clamp(fly.dist * Math.exp(e.deltaY * .0012), 25, 2200); return; }
    if (state.driving && !state.menu && !state.map) { e.preventDefault(); orbit.zoom = THREE.MathUtils.clamp(orbit.zoom * Math.exp(e.deltaY * .001), .55, 3.2); orbit.idle = 0; } }, { passive: false });
  // 터치: 한 손가락 이동, 두 손가락 핀치 확대
  const T = new Map(); cv.addEventListener('touchstart', e => { for (const t of e.changedTouches) T.set(t.identifier, [t.clientX, t.clientY]); if (T.size === 2) { const [a, b] = [...T.values()]; fly.pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); } }, { passive: true });
  cv.addEventListener('touchmove', e => { if (!fly.on || T.size !== 2) { for (const t of e.changedTouches) T.set(t.identifier, [t.clientX, t.clientY]); return; } for (const t of e.changedTouches) T.set(t.identifier, [t.clientX, t.clientY]); const [a, b] = [...T.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (fly.pinch) fly.dist = THREE.MathUtils.clamp(fly.dist * fly.pinch / d, 25, 2200); fly.pinch = d; }, { passive: true });
  cv.addEventListener('touchend', e => { for (const t of e.changedTouches) T.delete(t.identifier); fly.pinch = 0; }, { passive: true });
}
// 운전 카메라에 둘러보기 각도 적용 (updateCamera 끝에서 호출)
function applyOrbit(dt, base) {
  if (!orbit.drag) orbit.idle += dt;
  const back = orbit.idle > 3 && Math.abs(state.speed) > 1.5; // 손 뗀 뒤 3초 + 주행 중이면 천천히 뒤로 복귀
  if (back) { const k = 1 - Math.exp(-dt * 1.6); orbit.yaw -= Math.atan2(Math.sin(orbit.yaw), Math.cos(orbit.yaw)) * k; orbit.pitch -= orbit.pitch * k; }
  const active = Math.abs(Math.atan2(Math.sin(orbit.yaw), Math.cos(orbit.yaw))) > .01 || Math.abs(orbit.pitch) > .01 || Math.abs(orbit.zoom - 1) > .01;
  if (!active) return;
  if (state.cam === 1) { // 운전석: 고개 돌리기
    const az = state.heading + orbit.yaw, el = -.03 - orbit.pitch * .6, d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    camera.lookAt(camera.position.clone().add(d)); return; }
  const tgt = base.clone().add(new THREE.Vector3(0, 1.25, 0)), dist = (state.cam === 2 ? 40 : 6.4 + Math.abs(state.speed) * .06) * orbit.zoom;
  const az = state.heading + Math.PI + orbit.yaw, el = (state.cam === 2 ? .85 : .2) + orbit.pitch;
  const want = tgt.clone().add(new THREE.Vector3(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist));
  const h = castHit(tgt, want.clone().sub(tgt).normalize(), dist); if (h) want.copy(tgt).addScaledVector(want.clone().sub(tgt).normalize(), Math.max(1.5, h.distance - .6));
  camPos.lerp(want, orbit.drag ? 1 : 1 - Math.pow(.002, dt)); camera.position.copy(camPos); camLook.copy(tgt); camera.lookAt(tgt);
}
// 항공뷰
function updateFly(dt) {
  if (!fly.drag) { fly.tx += fly.vel[0] * .3; fly.tz += fly.vel[1] * .3; const f = Math.pow(.0004, dt); fly.vel = [fly.vel[0] * f, fly.vel[1] * f]; } // 손 뗀 뒤 짧은 관성
  const sp = fly.dist * dt * .9, cy = Math.cos(fly.yaw), sy = Math.sin(fly.yaw); // 키보드: WASD/화살표 이동, Q/E 회전, R/F 높이
  if (keys.w || keys.arrowup) { fly.tx -= sy * sp; fly.tz -= cy * sp; } if (keys.s || keys.arrowdown) { fly.tx += sy * sp; fly.tz += cy * sp; }
  if (keys.a || keys.arrowleft) { fly.tx -= cy * sp; fly.tz += sy * sp; } if (keys.d || keys.arrowright) { fly.tx += cy * sp; fly.tz -= sy * sp; }
  if (keys.q) fly.yaw += dt * .9; if (keys.e) fly.yaw -= dt * .9; if (keys.r) fly.dist = Math.max(25, fly.dist * Math.pow(.4, dt)); if (keys.f) fly.dist = Math.min(2200, fly.dist * Math.pow(2.5, dt));
  const a = geo(BOUNDS.s, BOUNDS.w), b = geo(BOUNDS.n, BOUNDS.e); fly.tx = THREE.MathUtils.clamp(fly.tx, Math.min(a.x, b.x), Math.max(a.x, b.x)); fly.tz = THREE.MathUtils.clamp(fly.tz, Math.min(a.z, b.z), Math.max(a.z, b.z));
  const tgt = new THREE.Vector3(fly.tx, groundY + 2, fly.tz), cp = Math.cos(fly.pitch);
  const want = tgt.clone().add(new THREE.Vector3(sy * cp * fly.dist, Math.sin(fly.pitch) * fly.dist, cy * cp * fly.dist));
  camera.position.lerp(want, 1 - Math.pow(.0001, dt)); camera.lookAt(tgt); camera.fov = THREE.MathUtils.lerp(camera.fov, 50, .1); camera.updateProjectionMatrix();
  state.x = fly.tx; state.z = fly.tz;
  if (frame % 10 === 0) { const ll = toLatLon(tgt); $('hudGeo').textContent = fmtLL(ll.lat, ll.lon); const area = AREAS.find(q => q.test(ll.lon)); if (area && $('area').dataset.a !== area.en) { $('area').dataset.a = area.en; $('area').querySelector('.en').textContent = area.en; $('area').querySelector('.ja').textContent = area.ja; } }
  if (frame % 3 === 0) drawMap($('miniC'), fly.tx, fly.tz, 1.6 + fly.dist / 260, 0, false);
}
function startFly(from) {
  initAudio && initAudio(); calibrateGround();
  const c = from || geo(33.5905, 130.4040); fly.tx = c.x; fly.tz = c.z; fly.dist = from ? 180 : 620; fly.pitch = from ? .75 : .95; fly.yaw = from ? state.heading + Math.PI : .6; fly.vel = [0, 0];
  fly.on = true; state.driving = false; car.visible = !!from; document.body.classList.add('flymode'); compass.cv.style.opacity = 0;
  if (!from) leaveTitle(); $('hud').classList.add('on'); $('flybar').style.display = 'flex'; $('prompt').classList.remove('on');
  if (audio && audio.ctx && audio.ctx.state === 'running') try { audio.ctx.suspend(); } catch (e) {}
}
function flyToDrive() {
  if (!fly.on) return;
  const p = roadSnap(fly.tx, fly.tz) || { x: fly.tx, z: fly.tz, h: fly.yaw + Math.PI }; fly.on = false; document.body.classList.remove('flymode'); $('flybar').style.display = 'none';
  state.x = p.x; state.z = p.z; state.heading = p.h; state.speed = 0; state.driving = true; state.lastSafe = { x: p.x, z: p.z, h: p.h }; car.visible = true;
  if (audio && audio.ctx) try { audio.ctx.resume(); } catch (e) {}
  startT = 0; camPos.copy(camera.position); orbit.yaw = 0; orbit.pitch = 0;
  sessionStart(); logBreak();
}
// UI: 메인 화면 차량 선택(목록 + 선택한 차 미리보기), 항공뷰 버튼, 항공뷰 하단 조작 안내
{ const pick = $('carpick');
  for (const [k, en] of CAR_CHOICES) { const d = document.createElement('div'); d.className = 'cc' + (k === playerCarKey ? ' on' : ''); d.dataset.k = k; d.innerHTML = `${en}<img alt="">`; d.onclick = () => selectCar(k); pick.appendChild(d); }
  $('btnFly').onclick = () => startFly();
  const bar = document.createElement('div'); bar.id = 'flybar'; bar.innerHTML = '<span><b>DRAG</b> 이동 &nbsp; <b>RIGHT DRAG</b> 회전·기울기 &nbsp; <b>WHEEL</b> 확대 &nbsp; <b>W A S D</b> 이동 &nbsp; <b>Q E</b> 회전 &nbsp; <b>M</b> 지도</span><button id="btnFlyDrive">DRIVE FROM HERE ↗</button>'; document.body.appendChild(bar);
  bar.querySelector('#btnFlyDrive').onclick = flyToDrive;
  // 주행 중 항공뷰로 바꾸는 버튼(V 키와 같음). 버튼이 포커스를 잡으면 스페이스(브레이크)가 버튼을 다시 누르게 되므로 포커스를 주지 않음
  $('btnAir').onclick = () => { if (state.driving && !fly.on && !state.menu && !state.map && !state.panel && !state.arriving && !state.archive) startFly(new THREE.Vector3(state.x, 0, state.z)); };
  for (const b of [$('btnAir'), bar.querySelector('#btnFlyDrive')]) b.addEventListener('pointerdown', e => e.preventDefault());
}
function selectCar(k) { playerCarKey = k; try { localStorage.setItem('cc_car', k); } catch (e) {} document.querySelectorAll('#carpick .cc').forEach(d => d.classList.toggle('on', d.dataset.k === k)); if (traffic.models && traffic.models[k]) usePlayerModel(traffic.models[k]); }
// 차량 미리보기 썸네일(실제 모델을 별도 렌더러로 1회 렌더)
function renderCarThumbs(models) { try {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); r.setSize(768, 448); r.outputColorSpace = THREE.SRGBColorSpace;
  const sc = new THREE.Scene(); sc.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6)); const dl = new THREE.DirectionalLight(0xffffff, 2.2); dl.position.set(3, 5, 4); sc.add(dl);
  const cam = new THREE.PerspectiveCamera(30, 384 / 224, .1, 100);
  for (const [k] of CAR_CHOICES) { const M = models[k]; const img = document.querySelector(`#carpick .cc[data-k="${k}"] img`); if (!M || !img) continue;
    const g = new THREE.Group(); for (const pt of M.parts) g.add(new THREE.Mesh(pt.geo, pt.mat)); sc.add(g);
    const bb = new THREE.Box3().setFromObject(g), c = bb.getCenter(new THREE.Vector3()), L = bb.getSize(new THREE.Vector3()).length();
    { const dir = new THREE.Vector3(.62, .28, .72).normalize(), v = new THREE.Vector3(); let d = L * 1.3; // 차 전체가 화면 안에 들어오도록 거리 맞춤(긴 차가 잘리던 문제)
      for (let it = 0; it < 3; it++) { cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c); cam.updateMatrixWorld(); let m = 0; for (let i = 0; i < 8; i++) { v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(cam); m = Math.max(m, Math.abs(v.x), Math.abs(v.y)); } d *= m / .9; }
      cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c); }
    r.render(sc, cam); img.src = cropThumb(r.domElement); sc.remove(g); }
  r.dispose(); r.forceContextLoss && r.forceContextLoss(); } catch (e) { console.warn('thumbs', e); } }
// 미리보기에서 차가 차지하는 부분만 잘라 냄(여백 없이, 잘림 없이 같은 너비로 보이게)
function cropThumb(src) { const W = src.width, H = src.height, t = document.createElement('canvas'); t.width = W; t.height = H; const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0); const d = g.getImageData(0, 0, W, H).data; let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return t.toDataURL(); const p = 8; x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(W - 1, x1 + p); y1 = Math.min(H - 1, y1 + p);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(t, x0, y0, o.width, o.height, 0, 0, o.width, o.height); return o.toDataURL(); }
function resetCar() {
  const s = roadSnap(state.x, state.z) || state.lastSafe || findSpawn(33.5899, 130.3994);
  fadeTo(() => { state.x = s.x; state.z = s.z; state.heading = s.h ?? state.heading; state.speed = 0; logBreak(); });
}
function fadeTo(fn) {
  if (state.fading) return; state.fading = true;
  $('fade').style.opacity = 1;
  setTimeout(() => { fn(); $('fade').style.opacity = 0; setTimeout(() => state.fading = false, 450); }, 480);
}

// ------------------------------------------------------------ journey log (이 브라우저에만 저장). 발표용 페이지의 기록과 섞이지 않게 별도 키 사용, 처음 한 번만 이전 기록을 이어받음
const LOGKEY = 'cc_journey';
const log = (() => { let d = null; try { d = JSON.parse(localStorage.getItem(LOGKEY) || 'null') || JSON.parse(localStorage.getItem('cc_log') || '{}'); } catch (e) {} return Object.assign({ visited: {}, dist: 0, time: 0, path: [], events: [], areas: {}, last: null, first: 0 }, d || {}); })();
function saveLog() { try { localStorage.setItem(LOGKEY, JSON.stringify({ visited: log.visited, dist: Math.round(log.dist), time: Math.round(log.time), path: log.path, events: log.events, areas: log.areas, last: log.last, first: log.first })); } catch (e) {} }
function logEvent(k, v) { log.events.push({ t: Date.now(), k, v }); if (log.events.length > 240) log.events.splice(0, log.events.length - 240); }
function logBreak() { if (!log.path.length || log.path[log.path.length - 1].length) log.path.push([]); } // 순간이동·재시작 지점에서 선을 끊음
function logPoint(x, z) { // 달린 길: 12m마다 한 점
  let s = log.path[log.path.length - 1]; if (!s) { s = []; log.path.push(s); }
  const n = s.length; if (n && Math.hypot(s[n - 2] - x, s[n - 1] - z) < 12) return;
  s.push(Math.round(x), Math.round(z));
  if (log._n === undefined) log._n = log.path.reduce((a, q) => a + q.length / 2, 0); else log._n++;
  while (log._n > 7000 && log.path.length > 1) { const f = log.path[0]; if (f.length <= 400) { log._n -= f.length / 2; log.path.shift(); } else { f.splice(0, 400); log._n -= 200; } }
}
const pad2 = v => String(v).padStart(2, '0');
const fmtLL = (lat, lon) => `${lat.toFixed(4)} N  ${lon.toFixed(4)} E`;
const fmtT = ts => { const d = new Date(ts); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const fmtD = ts => { const d = new Date(ts); return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`; };
const fmtM = d => d >= 1000 ? (d / 1000).toFixed(1) + ' KM' : Math.round(d / 5) * 5 + ' M';
const esc = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function visitOrder() { return Object.entries(log.visited).sort((a, b) => a[1] - b[1]).map(e => e[0]); }
function renderMenuStats() {
  $('stDist').textContent = (log.dist / 1000).toFixed(1);
  $('stTime').textContent = Math.floor(log.time / 60);
  $('stVisit').textContent = Object.keys(log.visited).length + ' / ' + POIS.length;
}

// ------------------------------------------------------------ 장소 도착: 차를 세우면 카메라가 차를 떠나 건물을 바라보고, 건물 이름이 크게 뜬 뒤 그 화면에서 장소 페이지로 넘어간다
function startArrive(p) {
  const c3 = new THREE.Vector3(state.x, groundY, state.z), to = new THREE.Vector3(p.pos.x - state.x, 0, p.pos.z - state.z); const d = to.length() || 1; to.multiplyScalar(1 / d);
  const eye = c3.clone().addScaledVector(to, -17).add(new THREE.Vector3(0, 8.5, 0));
  const from = c3.clone().add(new THREE.Vector3(0, 1.6, 0)), dir = eye.clone().sub(from), len = dir.length(); dir.normalize();
  const h = castHit(from, dir, len); if (h) eye.copy(from).addScaledVector(dir, Math.max(1.5, h.distance - .8)); // 카메라가 뒤쪽 건물 속으로 들어가지 않게
  const look = new THREE.Vector3(p.pos.x, groundY + THREE.MathUtils.clamp(d * .42, 12, 38), p.pos.z);
  state.arriving = { p, t: 0, p0: camera.position.clone(), l0: camLook.clone(), p1: eye, l1: look, fov0: camera.fov, shown: false, done: false };
  state.speed = 0; orbit.yaw = 0; orbit.pitch = 0; orbit.zoom = 1;
  document.body.classList.add('arriving'); $('prompt').classList.remove('on');
  $('arArea').textContent = `${p.area} — ${p.cat}`; $('arName').textContent = p.en; $('arSub').textContent = `${p.ja} — ${fmtLL(p.lat, p.lon)}`;
}
function updateArrive(dt) {
  const A = state.arriving, now = performance.now(); A.t += Math.min((now - (A.last || now)) / 1000, .12); A.last = now;
  const k = Math.min(1, A.t / 2.0), e = k * k * (3 - 2 * k);
  camera.position.copy(A.p0).lerp(A.p1, e); camLook.copy(A.l0).lerp(A.l1, e); camera.lookAt(camLook);
  camera.fov = THREE.MathUtils.lerp(A.fov0, 60, e); camera.updateProjectionMatrix();
  if (A.t > .5 && !A.shown) { A.shown = true; $('arrive').classList.add('on'); }
  if (A.t > 2.7 && !A.done) { A.done = true; state.wantShot = true; } // 다음 렌더 직후 화면을 잡아 장소 페이지 첫 장으로 씀
}
function finishArrive() {
  const A = state.arriving; let shot = null; try { shot = renderer.domElement.toDataURL('image/jpeg', .84); } catch (e) {}
  state.arriving = null; state.arriveCam = { p: A.p1.clone(), l: A.l1.clone() };
  openPanel(A.p, shot);
  setTimeout(() => { $('arrive').classList.remove('on'); }, 750);
}

// ------------------------------------------------------------ 장소 페이지(에디토리얼): HERO / THE PLACE / THE EXPERIENCE / DETAILS / CONTINUE THE JOURNEY
function openPanel(p, shot) {
  state.panel = p;
  const first = !log.visited[p.id];
  log.visited[p.id] = log.visited[p.id] || Date.now(); saveLog();
  const P = $('panel'), a = p.art, ord = visitOrder().indexOf(p.id) + 1, ja = AREAS.find(q => q.en === p.area).ja;
  P.dataset.layout = a.layout; P.dataset.arch = a.arch;
  P.style.setProperty('--ed-bg', a.bg); P.style.setProperty('--ed-ink', a.ink); P.style.setProperty('--ed-acc', a.acc); P.style.setProperty('--ed-sub', a.sub);
  { const n = p.en.length, t = n <= 14 ? 0 : n <= 24 ? 1 : n <= 36 ? 2 : 3, narrow = a.layout === 'B' || a.layout === 'E'; // 이름 길이와 지면 폭에 맞춘 제목 크기
    const vw = (narrow ? [8.6, 6.4, 4.8, 3.7] : [13.5, 9.6, 6.8, 5.1])[t]; P.style.setProperty('--hs', `min(${vw}vw, ${(vw * 1.95).toFixed(1)}vh)`); }
  P.classList.remove('photo');
  $('pPh').style.backgroundImage = 'none';
  if (p.photo) { const im = new Image(); im.onload = () => { if (state.panel !== p) return; $('pPh').style.backgroundImage = `url("${p.photo}")`; requestAnimationFrame(() => requestAnimationFrame(() => P.classList.add('photo'))); }; im.src = p.photo; }
  let credit = p.photo ? 'PHOTO — WIKIMEDIA COMMONS' : shot ? '3D CITY MODEL — PLATEAU' : '', isMap = false;
  if (!p.photo && !shot) { try { const c = document.createElement('canvas'); c.width = 1440; c.height = 1000; drawMap(c, p.pos.x, p.pos.z, .8, 0, false, { mark: p, noCar: true, s: 2 }); shot = c.toDataURL('image/jpeg', .86); credit = 'LOCATION MAP'; isMap = true; } catch (e) {} } // 사진이 없는 장소를 아카이브에서 다시 열 때: 위치 지도를 첫 장으로
  $('pShot').style.backgroundImage = shot ? `url(${shot})` : 'none';
  $('pCap').textContent = credit;
  $('edIdx').textContent = `NO. ${pad2(p.no)} / ${POIS.length} — VISIT ${pad2(ord)}`;
  $('pArea').textContent = `${p.area} — ${ja}`; $('pCoord').textContent = fmtLL(p.lat, p.lon); $('pCat').textContent = p.cat;
  $('pTitle').textContent = p.ko; $('pJa').textContent = p.ja === p.en ? '' : p.ja; $('pEn').textContent = p.en; $('pNo').textContent = pad2(p.no);
  $('pDesc').textContent = p.desc;
  $('pFacts').innerHTML = [['DISTRICT', `${p.area} ${ja}`], ['TYPE', p.cat], ['LAT', p.lat.toFixed(5) + ' N'], ['LON', p.lon.toFixed(5) + ' E']].map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  const det = p.photo ? `url("${p.photo}")` : shot && !isMap ? `url(${shot})` : '';
  document.querySelector('#panel .ed-detail').style.display = det ? '' : 'none'; P.classList.toggle('nodet', !det); $('pDetail').style.backgroundImage = det || 'none'; $('pDetailCap').textContent = det ? `DETAIL — ${p.en.toUpperCase()}` : '';
  $('pDo').innerHTML = p.todo.map((t, i) => `<li><b>${pad2(i + 1)}</b><span>${esc(t)}</span></li>`).join('');
  $('pInfo').innerHTML = [['ADDRESS', p.addr && `<span class="jp">${esc(p.addr)}</span>`], ['HOURS', p.hours && esc(p.hours)], ['WEB', p.url && `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`], ['COORDINATES', fmtLL(p.lat, p.lon), 1], ['FIRST VISIT', `${fmtD(log.visited[p.id])}  ${fmtT(log.visited[p.id])}`, 1], ['VISIT NO.', `${pad2(ord)} / ${POIS.length}`, 1]].filter(r => r[1]).map(([k, v, m]) => `<dt>${k}</dt><dd${m ? ' class="m"' : ''}>${v}</dd>`).join('');
  drawMap($('pLoc'), p.pos.x, p.pos.z, 1.1, 0, false, { mark: p, noCar: true, s: 1.6 });
  $('pLocCap').textContent = `LOCATION — NORTH UP — ${Math.round($('pLoc').width * 1.1 / 10) * 10} M ACROSS`;
  const near = POIS.filter(q => q !== p).map(q => [q, Math.hypot(q.pos.x - p.pos.x, q.pos.z - p.pos.z)]).sort((x, y) => x[1] - y[1]).slice(0, 4);
  $('pNear').innerHTML = '<h6>NEAREST PLACES — SET A PIN AND DRIVE</h6>' + near.map(([q, d]) => `<button data-id="${q.id}"><small>${pad2(q.no)}</small><b>${esc(q.ko)} <small>${esc(q.en)}</small></b><small>${fmtM(d)}${log.visited[q.id] ? ' — VISITED' : ''}</small><u>SET PIN ↗</u></button>`).join('');
  $('pNear').querySelectorAll('button').forEach(b => b.onclick = () => { const q = POIS.find(r => r.id === b.dataset.id); closePanel(); if (state.driving) { state.target = q; toast(`${q.ko} — 화면 위 나침반이 방향을 알려 줍니다`); } else toggleMap(true); });
  $('edScroll').scrollTop = 0; requestAnimationFrame(() => { $('edScroll').scrollTop = 0; });
  P.querySelectorAll('.ed-sec').forEach(s => { s.classList.remove('in'); edIO ? edIO.observe(s) : s.classList.add('in'); }); $('pPh').style.transform = '';
  P.classList.add('on');
  $('prompt').classList.remove('on');
  if (state.target === p) state.target = null;
  if (first) renderMenuStats();
  clearTimeout(state.coverT); state.coverT = setTimeout(() => { if (state.panel) state.cover = true; }, 950); // 페이지가 화면을 다 덮으면 뒤의 3D는 그리지 않음(스크롤을 부드럽게)
}
function closePanel() {
  if (!state.panel) return;
  state.dismissed.add(state.panel.id);
  state.panel = null; clearTimeout(state.coverT); state.cover = false;
  if (state.arriveCam && state.driving) { camPos.copy(state.arriveCam.p); camLook.copy(state.arriveCam.l); camera.position.copy(camPos); camera.lookAt(camLook); } // 건물을 보던 자리에서 차 뒤로 돌아옴(차 위치·방향·시간·날씨·기록은 그대로)
  state.arriveCam = null;
  $('panel').classList.remove('on'); document.body.classList.remove('arriving');
}
// 스크롤에 따라 구역이 한 번씩 드러남(이미지는 마스크, 글자는 이동) + 첫 장 사진의 절제된 패럴랙스
const edIO = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); edIO.unobserve(e.target); } }), { root: $('edScroll'), threshold: .12 }) : null;
{ let tick = false; $('edScroll').addEventListener('scroll', () => { if (tick) return; tick = true; requestAnimationFrame(() => { tick = false; const y = $('edScroll').scrollTop; if (y < innerHeight * 1.1) $('pPh').style.transform = `translate3d(0,${Math.min(y * .11, $('pPh').parentNode.clientHeight * .075).toFixed(1)}px,0)`; }); }, { passive: true }); }
$('pGo').onclick = closePanel; $('pClose').onclick = closePanel;
$('pMap').onclick = $('pMap2').onclick = () => { closePanel(); toggleMap(true); };

// ------------------------------------------------------------ Personal City Archive — "Your Fukuoka." (달린 길·숫자·발견한 장소·타임라인·포스터)
function journeyStats() {
  const order = visitOrder(), ar = new Set(Object.keys(log.areas)); order.forEach(id => { const p = POIS.find(q => q.id === id); if (p) ar.add(p.area); });
  return { order, km: log.dist / 1000, min: Math.floor(log.time / 60), places: order.length, areas: ar.size };
}
function openArchive() {
  if (state.entering || state.arriving) return;
  if (state.driving) { log.last = [Math.round(state.x), Math.round(state.z)]; saveLog(); }
  state.archive = true;
  const A = $('archive'), J = journeyStats(), now = Date.now();
  const lastLL = log.last ? toLatLon(new THREE.Vector3(log.last[0], 0, log.last[1])) : null;
  const SPAN = [5, 4, 3, 3, 5, 4, 4, 3, 5]; // 밀착 인화지처럼 줄마다 칸 너비가 다름(줄 높이는 같게)
  const places = J.order.map((id, i) => { const p = POIS.find(q => q.id === id); if (!p) return ''; const ts = log.visited[id];
    return `<figure data-id="${p.id}" class="${p.photo ? '' : 'np'}" style="grid-column:span ${SPAN[i % 9]}"><div class="ph" style="${p.photo ? `background-image:url('${p.photo}')` : ''}">${p.photo ? '' : esc(p.en)}</div><figcaption><em>${pad2(i + 1)}</em><b>${esc(p.ko)}</b><small>${p.area}</small><u>${esc(p.en)} — ${fmtD(ts)} ${fmtT(ts)} — REOPEN ↗</u></figcaption></figure>`; }).join('');
  const tl = [...J.order.map(id => ({ t: log.visited[id], k: 'VISIT', p: POIS.find(q => q.id === id) })), ...log.events.filter(e => e.k === 'start' || e.k === 'area').map(e => ({ t: e.t, k: e.k === 'start' ? 'START' : 'DISTRICT', v: e.v }))].filter(e => e.t && (e.k !== 'VISIT' || e.p)).sort((a, b) => a.t - b.t).slice(-60);
  const rows = tl.map(e => `<div><span>${fmtD(e.t)} ${fmtT(e.t)}</span><span>${e.k}</span><b>${e.k === 'VISIT' ? `${esc(e.p.ko)} <small class="mono">${esc(e.p.en)}</small>` : e.k === 'START' ? '주행 시작 <small class="mono">Tenjin, Watanabe-dori</small>' : `${esc(e.v)} ${AREAS.find(q => q.en === e.v)?.ja || ''} 진입`}</b></div>`).join('');
  A.innerHTML = `
  <header class="ar-bar g12"><span class="w">CITY CRUISE</span><span class="c mono">Personal City Archive — ${fmtD(now)}</span><span class="r"><button class="tlink" id="arPng2">Save poster</button><button class="tlink" id="arClose">Close</button></span></header>
  <section class="ar-hero g12"><h3><span class="mask"><span>Your</span></span><span class="mask"><span>Fukuoka.</span></span></h3>
    <div class="s mono">First drive — ${log.first ? fmtD(log.first) : '—'}<br>Last position — ${lastLL ? fmtLL(lastLL.lat, lastLL.lon) : '—'}<br>Stored in this browser only</div></section>
  <section class="ar-map"><canvas id="arMapC" width="2880" height="1400"></canvas>
    <div class="cap mono"><span>Route map</span><span>Tenjin — Nakasu — Hakata</span><span>North up</span></div>
    <div class="leg mono"><span><i style="width:22px;height:3px;background:#0068B2;outline:1px solid #F2F2EF"></i>Driven route</span><span><i style="width:9px;height:9px;border:1px solid #F2F2EF"></i>Start</span><span><i style="width:9px;height:9px;background:#0068B2;outline:1px solid #F2F2EF"></i>Last position</span><span><i style="width:9px;height:9px;border-radius:50%;background:#F2F2EF"></i>Visited</span></div></section>
  <section class="ar-sec g12"><div class="lab mono"><b>01</b>Journey in numbers</div>
    <div class="ar-num"><div><b>${J.km.toFixed(1)}<small>KM</small></b><span class="mono">Distance driven</span></div><div><b>${J.min}<small>MIN</small></b><span class="mono">Time in the city</span></div><div><b>${pad2(J.places)}<small>/ ${POIS.length}</small></b><span class="mono">Places discovered</span></div><div><b>${J.areas}<small>/ 3</small></b><span class="mono">Districts crossed</span></div></div></section>
  <section class="ar-sec g12"><div class="lab mono"><b>02</b>Discovered places</div><div id="arPlaces">${places || '<p class="empty">아직 발견한 장소가 없습니다. 건물 둘레의 파란 선 안에 차를 세우면 그 장소가 이곳에 기록됩니다.</p>'}</div></section>
  <section class="ar-sec g12"><div class="lab mono"><b>03</b>Journey timeline</div><div id="arTime">${rows || '<div><span>—</span><span>—</span><b>주행을 시작하면 시간순으로 기록됩니다.</b></div>'}</div></section>
  <section class="ar-sec ar-poster g12"><div class="lab mono"><b>04</b>Personal city poster</div><div class="pv"><canvas id="arPosterC" width="1600" height="2000"></canvas></div>
    <div class="tx"><p>달린 길과 발견한 장소로 만든 한 장의 포스터입니다. 더 달릴수록 파란 선이 늘어납니다.</p><button class="btn primary" id="arPng"><span>Save as PNG</span><i>↗</i></button><button class="btn" id="arBack"><span>${state.driving || fly.on ? 'Back to the city' : 'Close'}</span><i>↗</i></button></div></section>`;
  A.querySelectorAll('#arPlaces figure').forEach(f => f.onclick = () => { const p = POIS.find(q => q.id === f.dataset.id); closeArchive(); openPanel(p); });
  $('arClose').onclick = $('arBack').onclick = closeArchive; $('arPng').onclick = $('arPng2').onclick = savePoster;
  A.scrollTop = 0; A.classList.add('on');
  const draw = () => { if (!state.archive) return; const cv = $('arMapC'), c = geo((BOUNDS.n + BOUNDS.s) / 2, (BOUNDS.e + BOUNDS.w) / 2); drawMap(cv, c.x, c.z, 1.354, 0, false, { archive: true, s: 2 }); drawPoster($('arPosterC')); };
  draw(); Promise.all([document.fonts.load('600 80px "Inter Tight"'), document.fonts.load('500 20px "IBM Plex Mono"')]).then(draw).catch(() => {}); // 서체가 늦게 오면 다시 그림
  clearTimeout(state.coverT); state.coverT = setTimeout(() => { if (state.archive) state.cover = true; }, 950);
}
function closeArchive() { state.archive = false; clearTimeout(state.coverT); if (!state.panel) state.cover = false; $('archive').classList.remove('on'); }
// 포스터: 사용자의 경로로 만드는 한 장(4:5). 흰 종이 위에 머리글 띠 / 지도 / 큰 제목 + 발견한 장소 목록 / 숫자 / 바닥글을 서로 겹치지 않게 층으로 나눔
function drawPoster(cv) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, M = 96, J = journeyStats(), MT = 170, MB = 1090, MW = W - M * 2, MH = MB - MT;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, n = 0; const inc = (x, z) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); n++; };
  for (const s of log.path) for (let i = 0; i < s.length; i += 2) inc(s[i], s[i + 1]);
  for (const id of J.order) { const p = POIS.find(q => q.id === id); if (p) inc(p.pos.x, p.pos.z); }
  let cx, cz, mpp; const c = geo((BOUNDS.n + BOUNDS.s) / 2, (BOUNDS.e + BOUNDS.w) / 2);
  if (n < 2) { cx = c.x; cz = c.z; mpp = 2.45; } else { cx = (x0 + x1) / 2; cz = (z0 + z1) / 2; mpp = Math.max((x1 - x0) / (MW * .74), (z1 - z0) / (MH * .66), .85); } // 달린 범위에 맞춰 확대
  const t = document.createElement('canvas'); t.width = MW; t.height = MH; drawMap(t, cx, cz, mpp, 0, false, { archive: true, light: true, noBounds: true, pinAreas: true, s: 2, routeW: 4.5 });
  const INK = '#111315', mono = (px, w = 400) => `${w} ${px}px "IBM Plex Mono", monospace`, sp = v => { try { g.letterSpacing = v; } catch (e) {} };
  g.fillStyle = '#F2F2EF'; g.fillRect(0, 0, W, H); g.drawImage(t, M, MT); g.strokeStyle = INK; g.lineWidth = 2; g.strokeRect(M, MT, MW, MH);
  g.fillStyle = INK; g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  // 머리글 띠(지도 위 별도 여백)
  g.font = '600 36px "Inter Tight", sans-serif'; sp('0.5px'); g.fillText('CITY CRUISE', M, 118);
  g.font = mono(20); sp('2px'); g.fillText('PERSONAL CITY ARCHIVE', M + 470, 116); g.textAlign = 'right'; g.fillText(fmtD(Date.now()), W - M, 116); g.textAlign = 'left';
  // 제목: 왼쪽 940px 폭에 맞춤
  const TW = 940; g.font = '600 100px "Inter Tight", sans-serif'; sp('-5.2px'); const fs = Math.min(270, 100 * TW / g.measureText('Fukuoka.').width), y1 = MB + 48 + fs * .76, y2 = y1 + fs * .87;
  g.font = `600 ${fs}px "Inter Tight", sans-serif`; sp(`${-fs * .052}px`); g.fillText('Your', M - fs * .045, y1); g.fillText('Fukuoka.', M - fs * .045, y2);
  // 발견한 장소 목록: 제목 오른쪽의 독립된 단(제목과 96px 띄움)
  const names = J.order.map(id => POIS.find(q => q.id === id)).filter(Boolean), lx = M + TW + 96, lw = W - M - lx, ly = MB + 66, rows = Math.min(12, Math.floor((y2 - (ly + 52)) / 27) + 1), show = names.slice(0, names.length > rows ? rows - 1 : rows);
  g.font = mono(18, 500); sp('2px'); g.fillText(names.length ? `DISCOVERED  ${pad2(names.length)} / ${POIS.length}` : 'NO PLACES YET', lx, ly); g.fillRect(lx, ly + 16, lw, 2);
  g.font = mono(17); sp('1px');
  show.forEach((p, i) => { let s = `${pad2(i + 1)}  ${p.en.toUpperCase()}`; while (g.measureText(s).width > lw && s.length > 6) s = s.slice(0, -2) + '…'; g.fillText(s, lx, ly + 52 + i * 27); });
  if (names.length > show.length) g.fillText(`+ ${names.length - show.length} MORE`, lx, ly + 52 + show.length * 27);
  if (!names.length) g.fillText('PARK TO DISCOVER', lx, ly + 52);
  // 숫자
  const cols = [[J.km.toFixed(1), 'KM DRIVEN'], [String(J.min), 'MIN IN THE CITY'], [`${pad2(J.places)} / ${POIS.length}`, 'PLACES'], [`${J.areas} / 3`, 'DISTRICTS']], cw = MW / 4, hy = y2 + 66, ny = hy + 104;
  g.fillRect(M, hy, MW, 2);
  cols.forEach(([v, l], i) => { g.font = '500 76px "Inter Tight", sans-serif'; sp('-2.5px'); g.fillText(v, M + cw * i, ny); g.font = mono(18); sp('2px'); g.fillText(l, M + cw * i, ny + 38); });
  // 바닥글
  g.fillRect(M, H - M - 46, MW, 1);
  g.font = mono(17); sp('2px'); g.fillText('33°35′ N / 130°24′ E — FUKUOKA, JAPAN', M, H - M); g.textAlign = 'right'; g.fillText('DON’T JUST EXPLORE THE MAP. DRIVE THE CITY.', W - M, H - M); g.textAlign = 'left'; sp('0px');
}
function savePoster() { const cv = $('arPosterC'); if (!cv) return; drawPoster(cv); try { cv.toBlob(b => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `city-cruise-fukuoka-${fmtD(Date.now()).replace(/\./g, '')}.png`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'image/png'); } catch (e) { toast('포스터를 저장하지 못했습니다'); } }
function toggleAbout(v) { state.about = v ?? !state.about; $('about').classList.toggle('on', state.about); }
document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => { const v = b.dataset.nav; if (v === 'index') toggleMap(true); else if (v === 'archive') openArchive(); else if (v === 'about') toggleAbout(true); else toggleMenu(true); });
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => { const v = b.dataset.close; if (v === 'map') toggleMap(false); else if (v === 'menu') toggleMenu(false); else toggleAbout(false); });

// ------------------------------------------------------------ map (INDEX)
function toggleMap(v) {
  state.map = v ?? !state.map;
  $('map').classList.toggle('on', state.map);
  { const fb = document.getElementById('flybar'); if (fb) fb.style.visibility = state.map ? 'hidden' : ''; } // 항공뷰 조작 안내가 지도 위를 가리지 않게
  state.mapHover = null;
  if (state.map) renderPoiList();
}
function renderPoiList() {
  $('poiList').innerHTML = AREAS.map(a => { const L = POIS.filter(p => p.area === a.en); return `<p class="ar"><span>${a.en} ${a.ja}</span><span>${L.filter(p => log.visited[p.id]).length} / ${L.length}</span></p>` +
    L.map(p => `<button class="poi ${log.visited[p.id] ? 'v' : ''} ${state.target === p ? 't' : ''}" data-id="${p.id}"><em>${pad2(p.no)}</em><span>${p.ko}<small>${p.ja}</small></span><i>${state.target === p ? 'PIN' : log.visited[p.id] ? 'VISITED' : ''}</i></button>`).join(''); }).join('');
  $('poiList').querySelectorAll('.poi').forEach(b => { const p = POIS.find(q => q.id === b.dataset.id); b.onclick = () => { state.target = p; teleportTo(p.pos.x, p.pos.z); };
    b.onmouseenter = () => { state.mapHover = p; }; b.onmouseleave = () => { if (state.mapHover === p) state.mapHover = null; }; }); // 목록에 마우스를 올리면 지도 위 그 점에 이름표
}
{ const mn = $('mini'); mn.style.pointerEvents = 'auto'; mn.style.cursor = 'pointer'; mn.title = '지도 열기'; mn.addEventListener('click', () => toggleMap(true)); }
$('mapC').style.cursor = 'crosshair'; { const sb = document.querySelector('#map aside .sub'); if (sb) sb.innerHTML = '지도의 <b>점</b>을 누르면 운전 중엔 그곳에 <b>핀</b>이 찍혀 화면 위 나침반에 방향이 나오고, 항공뷰에선 그 장소가 화면 가운데로 옵니다. 지도의 빈 곳이나 아래 목록을 누르면 <b>그 위치로 바로 이동</b>합니다. 파란 선은 지금까지 달린 길입니다.'; }
// 지도 위 점에 마우스를 올리면 그 장소 이름만 보여 줌(점마다 이름을 늘어놓으면 겹쳐서 읽을 수 없었음)
$('mapC').addEventListener('mousemove', e => { const r = e.target.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; let best = null, bd = 16;
  for (const p of POIS) { const s = mapView.toScreen(p.pos); const d = Math.hypot(s.x - mx, s.y - my); if (d < bd) { bd = d; best = p; } }
  state.mapHover = best; e.target.style.cursor = best ? 'pointer' : 'crosshair'; });
$('mapC').addEventListener('mouseleave', () => { state.mapHover = null; });
$('mapC').addEventListener('click', e => {
  const r = e.target.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bd = 18;
  for (const p of POIS) { const s = mapView.toScreen(p.pos); const d = Math.hypot(s.x - mx, s.y - my); if (d < bd) { bd = d; best = p; } }
  if (best) { // 동그라미를 누른 경우
    if (fly.on) { fly.tx = best.pos.x; fly.tz = best.pos.z; fly.vel = [0, 0]; toggleMap(false); return; } // 항공뷰: 그 장소가 화면 가운데 오게
    state.target = state.target === best ? null : best; renderPoiList(); return; // 운전 중: 핀 찍기(같은 곳을 다시 누르면 해제) → 화면 위 나침반에 방향 표시
  }
  // 빈 곳: 누른 위치로 바로 이동
  const dest = mapView.toWorld ? mapView.toWorld(mx, my) : null;
  if (!dest) return;
  teleportTo(dest.x, dest.z);
});
function teleportTo(x, z) {
  const s = roadSnap(x, z); if (!s) return;
  toggleMap(false);
  if (fly.on) { fly.tx = s.x; fly.tz = s.z; fly.vel = [0, 0]; return; } // 항공뷰에서는 그 위치가 화면 가운데로
  if (!state.driving) startDriving(true);
  fadeTo(() => { state.x = s.x; state.z = s.z; state.heading = s.h; state.speed = 0; state.lastSafe = { x: s.x, z: s.z, h: s.h }; logBreak();
    if (traffic.cars) traffic.cars.forEach(c => { c.alive = false; c.spawned = false; }); }); // 순간이동 직후(화면 암전 중) 주변 교통 재배치
}

// 지도 바탕: 단색 도로 지도(건물 외곽 + 수면 + 도로). 어두운 판(화면)과 밝은 판(포스터) 두 가지
const mono = {};
function monoMap(light) {
  if (!RC.ready) return null; const key = light ? 'l' : 'd'; const m = mono[key];
  if (m && (m.lm || !LM)) return m.cv;
  const cv = m ? m.cv : document.createElement('canvas'); cv.width = roadCanvas.width; cv.height = roadCanvas.height; const g = cv.getContext('2d');
  g.fillStyle = light ? '#F2F2EF' : '#111315'; g.fillRect(0, 0, cv.width, cv.height);
  if (LM) { const t = document.createElement('canvas'); t.width = LM.w; t.height = LM.h; const tg = t.getContext('2d'), im = tg.createImageData(LM.w, LM.h), d = im.data;
    const cb = light ? [229, 229, 225] : [29, 32, 35], cw = light ? [212, 218, 221] : [6, 7, 8];
    for (let i = 0; i < LM.data.length; i++) { const c = WM.data && WM.data[i] ? cw : (LM.data[i] & 4) ? cb : null; if (c) { d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255; } }
    tg.putImageData(im, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(t, 0, 0, cv.width, cv.height); }
  const r = document.createElement('canvas'); r.width = cv.width; r.height = cv.height; const rg = r.getContext('2d'); rg.drawImage(roadCanvas, 0, 0); rg.globalCompositeOperation = 'source-in'; rg.fillStyle = light ? '#C6C9CA' : '#515960'; rg.fillRect(0, 0, r.width, r.height);
  g.drawImage(r, 0, 0);
  mono[key] = { cv, lm: !!LM }; return cv;
}
// 지도 그리기 — 북쪽이 위. 파란색은 달린 길·내 위치·핀에만 쓴다
const mapView = { toScreen: () => ({ x: 0, y: 0 }) };
function drawMap(cv, cx, cz, metersPerPx, rotate, full, opt = {}) {
  const g = cv.getContext('2d'); const W = cv.width, H = cv.height, S = opt.s || Math.max(1, W / (cv.clientWidth || W)), light = !!opt.light;
  const INK = light ? '#111315' : '#F2F2EF', BG = light ? '#F2F2EF' : '#111315', BLUE = '#0068B2', FAINT = light ? 'rgba(17,19,21,.5)' : 'rgba(242,242,239,.5)';
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = BG; g.fillRect(0, 0, W, H);
  const ex = E_DIR.x, ez = E_DIR.z, nx = N_DIR.x, nz = N_DIR.z;
  const sx = (x, z) => ((x - cx) * ex + (z - cz) * ez) / metersPerPx, sy = (x, z) => -((x - cx) * nx + (z - cz) * nz) / metersPerPx;
  const toS = p => ({ x: sx(p.x, p.z), y: sy(p.x, p.z) });
  g.translate(W / 2, H / 2);
  if (rotate) g.rotate(rotate);
  const mm = monoMap(light); if (mm) { const a = toS(geo(33.6030, 130.3880)); g.drawImage(mm, a.x, a.y, mm.width * RC.mpp / metersPerPx, mm.height * RC.mpp / metersPerPx); }
  // 탐방 구역 경계
  if (!opt.noBounds) { const a = toS(geo(BOUNDS.n, BOUNDS.w)), b = toS(geo(BOUNDS.s, BOUNDS.e)); g.strokeStyle = FAINT; g.setLineDash([2 * S, 5 * S]); g.lineWidth = S; g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); g.setLineDash([]); }
  // 달린 길(어두운 판에서는 흰 외곽선을 받쳐 파랑이 묻히지 않게)
  { const lw = (opt.routeW || (full ? 3 : opt.archive ? 3.4 : 2.6)) * S; g.lineJoin = 'round'; g.lineCap = 'round';
    for (const pass of light ? [1] : [0, 1]) { g.beginPath(); for (const s of log.path) for (let i = 0; i < s.length; i += 2) { const x = sx(s[i], s[i + 1]), y = sy(s[i], s[i + 1]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
      if (pass) { g.strokeStyle = BLUE; g.lineWidth = lw; } else { g.strokeStyle = 'rgba(242,242,239,.92)'; g.lineWidth = lw + 1.6 * S; } g.stroke(); } }
  // 구역 이름
  if (full || opt.archive) { g.font = `600 ${(opt.archive ? 14 : 13) * S}px "Inter Tight", "Noto Sans JP", sans-serif`; g.fillStyle = FAINT; try { g.letterSpacing = `${2.4 * S}px`; } catch (e) {}
    if (opt.pinAreas) { // 포스터: 구역 이름을 지도 틀 안 위쪽에 고정(확대돼도 잘리거나 틀 밖 글자와 겹치지 않게), 그 구역이 충분히 보일 때만
      for (const [t, a, b] of [['TENJIN 天神', BOUNDS.w, 130.4045], ['NAKASU 中洲', 130.4045, 130.4140], ['HAKATA 博多', 130.4140, BOUNDS.e]]) { const xa = Math.max(toS(geo(BOUNDS.n, a)).x, -W / 2), xb = Math.min(toS(geo(BOUNDS.n, b)).x, W / 2); if (xb - xa >= g.measureText(t).width + 36 * S) g.fillText(t, xa + 16 * S, -H / 2 + 34 * S); } }
    else for (const [t, la, lo] of [['TENJIN 天神', 33.5981, 130.3935], ['NAKASU 中洲', 33.5981, 130.4052], ['HAKATA 博多', 33.5981, 130.4147]]) { const s = toS(geo(la, lo)); g.fillText(t, s.x, s.y); } try { g.letterSpacing = '0px'; } catch (e) {}
    g.strokeStyle = light ? 'rgba(17,19,21,.22)' : 'rgba(242,242,239,.22)'; g.lineWidth = S; g.beginPath(); for (const lo of [130.4045, 130.4140]) { const a = toS(geo(BOUNDS.n, lo)), b = toS(geo(BOUNDS.s, lo)); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); } g.stroke(); } // 구역 경계
  // 장소: 점만 그리고, 이름은 마우스를 올린 장소 하나만(전체 지도)
  const order = opt.archive ? visitOrder() : null, arch = [], dotR = (full ? 5.5 : opt.archive ? 5.5 : 3.4) * S;
  for (const p of POIS) {
    const v = log.visited[p.id]; if ((opt.archive && !v) || opt.mark === p) continue;
    const s = toS(p.pos), hv = full && state.mapHover === p, tg = !opt.archive && state.target === p; if (tg) continue;
    g.save(); g.translate(s.x, s.y); if (rotate) g.rotate(-rotate);
    g.beginPath(); g.arc(0, 0, hv ? dotR + 2 * S : dotR, 0, 7); g.fillStyle = v ? INK : BG; g.fill(); g.strokeStyle = INK; g.lineWidth = 1.4 * S; g.stroke();
    if (opt.archive) arch.push({ x: s.x, y: s.y, t: pad2(order.indexOf(p.id) + 1) });
    g.restore();
  }
  if (arch.length) { // 방문 순서 번호: 다른 점·번호와 겹치지 않는 쪽(오른쪽→왼쪽→위→아래→대각선)에 놓음
    g.font = `500 ${11 * S}px "IBM Plex Mono", monospace`; g.fillStyle = INK; const tw = g.measureText('00').width, th = 9 * S, d = dotR + 4 * S, boxes = arch.map(a => [a.x - dotR - S, a.y - dotR - S, a.x + dotR + S, a.y + dotR + S]);
    const hit = r => boxes.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    for (const a of arch) { const C = [[d, -th / 2], [-d - tw, -th / 2], [-tw / 2, -d - th], [-tw / 2, d], [d * .75, -d - th * .6], [d * .75, d - th * .4], [-d * .75 - tw, -d - th * .6], [-d * .75 - tw, d - th * .4]]; let c = C[0];
      for (const k of C) { if (!hit([a.x + k[0] - S, a.y + k[1] - S, a.x + k[0] + tw + S, a.y + k[1] + th + S])) { c = k; break; } }
      boxes.push([a.x + c[0], a.y + c[1], a.x + c[0] + tw, a.y + c[1] + th]); g.fillText(a.t, a.x + c[0], a.y + c[1] + th); } }
  const sq = (x, y, k, fill) => { g.fillStyle = fill; g.strokeStyle = INK; g.lineWidth = 1.6 * S; g.fillRect(x - k, y - k, k * 2, k * 2); g.strokeRect(x - k, y - k, k * 2, k * 2); };
  if (state.target && !opt.archive && !opt.mark) { const s = toS(state.target.pos), k = (full ? 8 : 6) * S; sq(s.x, s.y, k, BLUE); g.fillStyle = '#F2F2EF'; g.fillRect(s.x - 1.5 * S, s.y - 1.5 * S, 3 * S, 3 * S); } // 핀
  if (opt.mark) { const s = toS(opt.mark.pos); g.strokeStyle = FAINT; g.lineWidth = S; g.beginPath(); g.moveTo(-W, s.y); g.lineTo(W, s.y); g.moveTo(s.x, -H); g.lineTo(s.x, H); g.stroke(); sq(s.x, s.y, 7 * S, BLUE); }
  if (full && state.mapHover) { // 이름표
    const p = state.mapHover, s = toS(p.pos), f1 = `600 ${14 * S}px "Inter Tight", sans-serif`, f2 = `500 ${11.5 * S}px Pretendard, "Noto Sans JP", sans-serif`, t2 = p.ko + '   ' + p.ja + (log.visited[p.id] ? '   VISITED' : '');
    g.font = f1; const w1 = g.measureText(p.en).width; g.font = f2; const w2 = g.measureText(t2).width;
    const tw = Math.max(w1, w2) + 24 * S, th = 50 * S; let bx = s.x + 13 * S, by = s.y - th - 9 * S; if (by < -H / 2 + 8 * S) by = s.y + 13 * S; if (bx + tw > W / 2 - 8 * S) bx = s.x - tw - 13 * S;
    g.fillStyle = '#111315'; g.fillRect(bx, by, tw, th); g.strokeStyle = '#F2F2EF'; g.lineWidth = S; g.strokeRect(bx + S / 2, by + S / 2, tw - S, th - S);
    g.fillStyle = '#F2F2EF'; g.font = f1; g.fillText(p.en, bx + 12 * S, by + 21 * S); g.fillStyle = 'rgba(242,242,239,.66)'; g.font = f2; g.fillText(t2, bx + 12 * S, by + 39 * S);
  }
  let ang = 0;
  if (opt.archive) { // 출발점(빈 사각형)과 마지막 위치(파란 사각형)
    const f = log.path.find(s => s.length); if (f) sq(sx(f[0], f[1]), sy(f[0], f[1]), 5 * S, BG);
    if (log.last) sq(sx(log.last[0], log.last[1]), sy(log.last[0], log.last[1]), 6 * S, BLUE);
  } else if (!opt.noCar) { // 내 차
    g.save(); g.translate(sx(state.x, state.z), sy(state.x, state.z)); if (rotate) g.rotate(-rotate);
    const fwd = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading)); ang = Math.atan2(fwd.dot(E_DIR), fwd.dot(N_DIR));
    g.rotate(ang); g.scale(S * (full ? 1 : .86), S * (full ? 1 : .86)); g.fillStyle = BLUE; g.strokeStyle = '#F2F2EF'; g.lineWidth = 2; g.lineJoin = 'miter';
    g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4.5); g.lineTo(-8, 9); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }
  g.restore();
  if (full) mapView.toScreen = p => { const s = toS(p); const k = cv.clientWidth / W; return { x: (s.x + W / 2) * k, y: (s.y + H / 2) * k }; };
  if (full) mapView.toWorld = (mx, my) => { const k = cv.clientWidth / W; const e = (mx / k - W / 2) * metersPerPx, n = -(my / k - H / 2) * metersPerPx; const c0 = new THREE.Vector3(cx, 0, cz); return c0.addScaledVector(E_DIR, e).addScaledVector(N_DIR, n); };
  return ang;
}

// ------------------------------------------------------------ menu (SETTINGS)
function toggleMenu(v) {
  state.menu = v ?? !state.menu;
  $('menu').classList.toggle('on', state.menu);
  if (state.menu) renderMenuStats();
}
$('mResume').onclick = () => toggleMenu(false);
$('mReset').onclick = () => { toggleMenu(false); if (state.driving) resetCar(); };
$('mArchive').onclick = () => { toggleMenu(false); openArchive(); };
// 주행 기록 지우기(전시에서 다음 관람객이 새로 시작할 수 있게). 한 번 더 눌러야 지워짐
{ const b = $('mClear'); let armed = 0; b.onclick = () => { if (Date.now() - armed > 4000) { armed = Date.now(); b.textContent = 'Press again to erase'; setTimeout(() => { b.textContent = 'Erase journey record'; }, 4000); return; }
    armed = 0; Object.assign(log, { visited: {}, dist: 0, time: 0, path: [], events: [], areas: {}, last: null, first: 0, _n: 0, started: false }); state.areaName = ''; state.dismissed.clear(); if (state.driving) sessionStart(); saveLog(); renderMenuStats(); b.textContent = 'Erase journey record'; toast('주행 기록을 지웠습니다'); }; }
document.querySelectorAll('[data-time]').forEach(b => b.onclick = () => { timeIdx = +b.dataset.time; applyEnv(); });
document.querySelectorAll('[data-wx]').forEach(b => b.onclick = () => { wxIdx = +b.dataset.wx; applyEnv(); });
document.querySelectorAll('#segSnd button').forEach(b => b.onclick = () => { soundOn = b.dataset.v === '1'; document.querySelectorAll('#segSnd button').forEach(x => x.classList.toggle('on', x === b)); $('envSnd').textContent = soundOn ? 'SOUND ON' : 'SOUND OFF'; });
document.querySelector('#segSnd button[data-v="1"]').classList.add('on');

// ------------------------------------------------------------ driving update
const MAX_F = 16.7, MAX_BOOST = 25, MAX_R = 6;
function updateCar(dt) {
  const frozen = state.panel || state.map || state.menu || state.fading || state.archive || state.about;
  const up = !frozen && (keys['w'] || keys['arrowup']);
  const down = !frozen && (keys['s'] || keys['arrowdown']);
  const left = !frozen && (keys['a'] || keys['arrowleft']);
  const right = !frozen && (keys['d'] || keys['arrowright']);
  const brake = !frozen && keys[' '];
  const boost = keys['shift'];
  let v = state.speed, throttle = 0;
  if (up) { throttle = 1; v += (v < 0 ? 14 : 7.5 * (1 - Math.max(0, v) / (boost ? MAX_BOOST : MAX_F) * .6)) * dt; }
  if (down) { if (v > .3) v -= 13 * dt; else { v -= 4 * dt; throttle = .5; } }
  if (brake) v -= Math.sign(v) * Math.min(Math.abs(v), 22 * dt);
  if (!up && !down) v -= Math.sign(v) * Math.min(Math.abs(v), (1.2 + Math.abs(v) * .06) * dt);
  v = THREE.MathUtils.clamp(v, -MAX_R, boost ? MAX_BOOST : MAX_F);
  if (frozen) v *= Math.pow(.02, dt);
  const steerIn = (left ? 1 : 0) - (right ? 1 : 0);
  state.steer += (steerIn - state.steer) * Math.min(1, dt * 6);
  const yaw = state.steer * .62 * v / 2.6 / (1 + Math.abs(v) * .045);
  state.heading += yaw * dt;
  const fwd = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));
  // collision
  const moveDir = v >= 0 ? fwd.clone() : fwd.clone().negate();
  const origin = new THREE.Vector3(state.x, groundY + .9, state.z);
  const step = Math.abs(v) * dt;
  const HALF = 2.35;
  let blocked = false;
  if (Math.abs(v) > .05) {
    const side = new THREE.Vector3(moveDir.z, 0, -moveDir.x);
    for (const off of [0, .8, -.8]) {
      const o = origin.clone().addScaledVector(side, off);
      const h = castHit(o, moveDir, HALF + step + .2);
      if (h) {
        blocked = true;
        const pen = HALF + step + .2 - h.distance;
        state.x -= moveDir.x * Math.max(0, pen - step); state.z -= moveDir.z * Math.max(0, pen - step);
        if (off !== 0) state.heading += Math.sign(off) * (v > 0 ? -1 : 1) * .02;
        break;
      }
    }
  }
  if (!blocked && Math.abs(v) > .05) {
    const fx = state.x + moveDir.x * (HALF - .6 + step), fz = state.z + moveDir.z * (HALF - .6 + step);
    if (propHit(fx, fz, .95) || propHit(state.x + moveDir.x * step, state.z + moveDir.z * step, .95) || trafficHit(fx, fz, .9)) blocked = true;
  }
  if (Math.abs(v) > .5) { // 보행자는 막지 않고 치고 지나감 (GTA식)
    for (const o of [HALF - .4, 0, -HALF + .6]) { const hp = pedHitTest(state.x + moveDir.x * o, state.z + moveDir.z * o, 1.0); if (hp) { knockPed(hp, moveDir.x * Math.sign(v), moveDir.z * Math.sign(v), v); v *= .93; shake = Math.max(shake, .25); } }
  }
  if (!blocked && Math.abs(v) > .05 && isWater(state.x + moveDir.x * (HALF + step), state.z + moveDir.z * (HALF + step))) { blocked = true; state.waterT = performance.now(); }
  if (blocked) { if (Math.abs(v) > 6) shake = .5; v = -v * .15; }
  else { state.x += moveDir.x * step; state.z += moveDir.z * step; }
  // side push (회전 중 벽 통과 방지)
  for (const sgn of [1, -1]) {
    const sd = new THREE.Vector3(fwd.z * sgn, 0, -fwd.x * sgn);
    const h = castHit(origin, sd, 1.05);
    if (h) { state.x -= sd.x * (1.05 - h.distance); state.z -= sd.z * (1.05 - h.distance); }
  }
  state.speed = v;
  log.dist += step; if (step > .001) logPoint(state.x, state.z);
  // bounds
  const inside = inBounds(state.x, state.z, 0);
  const nearWater = performance.now() - (state.waterT || 0) < 2200;
  const gmsg = !inside ? '탐방 구역 경계입니다. 방향을 돌려주세요.' : '강입니다. 다리를 이용해 건너가세요.';
  const gs = $('guide').querySelector('span'); if (gs.textContent !== gmsg) gs.textContent = gmsg;
  $('guide').classList.toggle('on', !inside || nearWater);
  if (inside && Math.abs(v) < 12 && performance.now() % 1000 < 40) state.lastSafe = { x: state.x, z: state.z, h: state.heading };
  if (!inBounds(state.x, state.z, HARD) && !state.fading) resetCar();
  if (!inside) { const c = geo((BOUNDS.n + BOUNDS.s) / 2, (BOUNDS.e + BOUNDS.w) / 2); const dir = new THREE.Vector2(c.x - state.x, c.z - state.z).normalize(); state.x += dir.x * dt * 2; state.z += dir.y * dt * 2; }
  // car transform
  car.position.set(state.x, groundY + .08, state.z);
  car.rotation.set(0, state.heading, 0);
  car.children[0].rotation.z = 0;
  const pitch = THREE.MathUtils.clamp(-(up ? .012 : 0) + (brake || (down && v > 0) ? .02 : 0), -.03, .03);
  car.rotation.x = THREE.MathUtils.lerp(car.rotation.x, pitch, .1);
  car.rotation.z = THREE.MathUtils.lerp(car.rotation.z || 0, -state.steer * Math.min(Math.abs(v) / 16, 1) * .035, .1);
  if (car.fw) { car.fw.forEach((w, i) => { if (w.userData.by === undefined) w.userData.by = w.rotation.y; w.rotation.x += v * dt / .33; if (i < 2) w.rotation.y = w.userData.by + state.steer * .45; }); }
  else for (let i = 0; i < 4; i++) { const w = car.wheels[i]; w.children.forEach(c => c.rotation.x += v * dt / .36); if (i < 2) w.rotation.y = state.steer * .45; }
  car.tailM.emissiveIntensity = (brake || (down && v > .3)) ? 4 : (cur.night ? 2.2 : .8);
  updateAudio(throttle);
  // HUD
  $('spd').textContent = Math.round(Math.abs(v) * 3.6);
  $('gR').classList.toggle('on', v < -.1); $('gD').classList.toggle('on', v >= -.1);
  const ll = toLatLon(car.position);
  const area = AREAS.find(a => a.test(ll.lon));
  if ($('area').dataset.a !== area.en) { $('area').dataset.a = area.en; $('area').querySelector('.en').textContent = area.en; $('area').querySelector('.ja').textContent = area.ja; }
  if (state.areaName !== area.en) { if (state.areaName) logEvent('area', area.en); state.areaName = area.en; if (!log.areas[area.en]) log.areas[area.en] = Date.now(); } // 지나간 구역 기록
  if (frame % 10 === 0) $('hudGeo').textContent = fmtLL(ll.lat, ll.lon);
  // POI zones
  let zone = null;
  for (const p of POIS) { const d = Math.hypot(p.pos.x - state.x, p.pos.z - state.z); p.dist = d; if (d < p.r && (!zone || d < zone.dist)) zone = p; }
  if (zone !== state.insideZone) { if (state.insideZone) state.dismissed.delete(state.insideZone.id); state.insideZone = zone; state.stopT = 0; }
  if (zone && !state.panel) {
    $('prompt').classList.add('on');
    { const t = state.dismissed.has(zone.id) ? `${zone.ko} — 다시 보려면 구역을 나갔다 오세요` : `${zone.ko} — 차를 세우면 장소가 열립니다`; if ($('promptTxt').textContent !== t) { $('promptTxt').textContent = t; $('prompt').firstElementChild.textContent = state.dismissed.has(zone.id) ? 'DISCOVERED' : 'PARK TO DISCOVER'; } }
    if (Math.abs(v) < .4 && !state.dismissed.has(zone.id) && !frozen) { state.stopT += dt; if (state.stopT > .7) startArrive(zone); } else state.stopT = 0;
  } else $('prompt').classList.remove('on');
  // nav: 핀 방향은 화면 위 나침반으로(예전 화살표 표시 대체)
  $('navarrow').classList.remove('on'); updateCompass();
}

// ------------------------------------------------------------ 나침반(화면 위 가운데): 보는 방향 기준 동서남북 눈금 + 핀 방향·거리
const compass = (() => { const cv = document.createElement('canvas'); cv.id = 'compass'; cv.width = 1120; cv.height = 132;
  cv.style.cssText = 'position:absolute;left:50%;top:14px;transform:translateX(-50%);width:560px;max-width:44vw;height:auto;pointer-events:none;opacity:0;transition:opacity .3s';
  $('hud').appendChild(cv); return { cv, g: cv.getContext('2d'), dir: new THREE.Vector3() }; })();
function updateCompass() {
  const t = state.target, cv = compass.cv; cv.style.opacity = t && !state.map ? 1 : 0; if (!t || frame % 2) return;
  const g = compass.g, W = cv.width, H = cv.height, SPAN = 180, pxd = W / SPAN; // 화면 폭 = 180도
  camera.getWorldDirection(compass.dir); const hd = (Math.atan2(compass.dir.dot(E_DIR), compass.dir.dot(N_DIR)) * 180 / Math.PI + 360) % 360; // 보는 방향(북 0, 시계방향)
  const dx = t.pos.x - state.x, dz = t.pos.z - state.z, dv = compass.dir.set(dx, 0, dz), tb = (Math.atan2(dv.dot(E_DIR), dv.dot(N_DIR)) * 180 / Math.PI + 360) % 360, dist = Math.hypot(dx, dz);
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(17,19,21,.62)'; g.fillRect(0, 0, W, 66); g.fillStyle = 'rgba(242,242,239,.6)'; g.fillRect(0, 64, W, 2);
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  const NAMES = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let a = Math.ceil((hd - SPAN / 2) / 5) * 5; a <= hd + SPAN / 2; a += 5) { const x = W / 2 + (a - hd) * pxd, m = ((a % 360) + 360) % 360; if (x < 22 || x > W - 22) continue;
    if (NAMES[m]) { const main = m % 90 === 0; g.fillStyle = '#F2F2EF'; g.font = main ? '600 28px "Inter Tight", sans-serif' : '500 16px "IBM Plex Mono", monospace'; g.fillText(NAMES[m], x, 36); g.fillRect(x - 1, 47, 2, 17); }
    else if (m % 15 === 0) { g.fillStyle = 'rgba(242,242,239,.72)'; g.font = '400 15px "IBM Plex Mono", monospace'; g.fillText(String(m).padStart(3, '0'), x, 35); g.fillRect(x - 1, 53, 2, 11); }
    else { g.fillStyle = 'rgba(242,242,239,.45)'; g.fillRect(x - 1, 58, 2, 6); } }
  g.fillStyle = '#F2F2EF'; g.fillRect(W / 2 - 1.5, 44, 3, 32); // 가운데 = 지금 보는 방향
  // 핀: 눈금 위 해당 방위에 파란 사각형(보이는 범위 밖이면 가장자리에 붙여 화살표로)
  let rel = ((tb - hd + 540) % 360) - 180; const out = Math.abs(rel) > SPAN / 2 - 8, px = W / 2 + THREE.MathUtils.clamp(rel, -SPAN / 2 + 8, SPAN / 2 - 8) * pxd;
  g.fillStyle = '#0068B2'; g.strokeStyle = '#F2F2EF'; g.lineWidth = 2.5; g.lineJoin = 'miter';
  if (out) { const sgn = Math.sign(rel); g.beginPath(); g.moveTo(px + sgn * 16, 65); g.lineTo(px - sgn * 8, 49); g.lineTo(px - sgn * 8, 81); g.closePath(); g.fill(); g.stroke(); }
  else { g.fillRect(px - 12, 53, 24, 24); g.strokeRect(px - 12, 53, 24, 24); }
  const label = t.en.toUpperCase() + '  —  ' + fmtM(dist); g.font = '500 20px "IBM Plex Mono", monospace'; try { g.letterSpacing = '1.5px'; } catch (e) {} const lw = g.measureText(label).width + 36, lx = THREE.MathUtils.clamp(px, lw / 2 + 2, W - lw / 2 - 2);
  g.fillStyle = '#111315'; g.fillRect(lx - lw / 2, 90, lw, 40); g.strokeStyle = 'rgba(242,242,239,.75)'; g.lineWidth = 1.5; g.strokeRect(lx - lw / 2 + .75, 90.75, lw - 1.5, 38.5); g.fillStyle = '#F2F2EF'; g.fillText(label, lx, 117); try { g.letterSpacing = '0px'; } catch (e) {}
}
// ------------------------------------------------------------ 공간 라벨: 장소의 3D 위치에 붙는 이름표. 거리 단계별로 정보량이 달라진다
//  멀리 = 이름 + 점 / 중간 = 영문명·일본어명·분류·가는 지시선 / 가까이 = 방문 여부·주차 안내·거리
const spatial = (() => { const root = $('spatial'); const items = POIS.map(p => { const el = document.createElement('div'); el.className = 'sl';
    el.innerHTML = `<i class="ln"></i><i class="dot"></i><div class="tx"><div class="nm">${esc(p.en)}</div><div class="ja">${p.ja === p.en ? '' : esc(p.ja)}</div><div class="ct"></div><span class="ds"></span><span class="pk"></span></div>`;
    root.appendChild(el); return { p, el, ct: el.querySelector('.ct'), ds: el.querySelector('.ds'), pk: el.querySelector('.pk'), tier: '', d: 0, txt: '' }; });
  return { items, v: new THREE.Vector3(), on: [] }; })();
function updateSpatial() {
  const W = innerWidth, H = innerHeight, air = fly.on, v = spatial.v;
  const anchor = d => air ? 34 : THREE.MathUtils.clamp(12 + d * .065, 14, 80);
  const proj = it => { v.set(it.p.pos.x, groundY + anchor(it.d), it.p.pos.z).project(camera); if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) return false; it.sx = (v.x * .5 + .5) * W; it.sy = (-v.y * .5 + .5) * H; return true; };
  if (frame % 6 === 0) { // 어떤 라벨을 어떤 단계로 보일지: 가까운 것부터, 서로 겹치지 않게, 너무 많지 않게
    const cx = air ? fly.tx : state.x, cz = air ? fly.tz : state.z; let nMid = 0, nFar = 0, nNear = 0;
    const placed = [[0, 0, 380, 112], [W - 270, 0, W, 104], [0, H - 250, air ? 260 : 430, H], air ? [W / 2 - 330, H - 80, W / 2 + 330, H] : [W - 280, H - 210, W, H], [W / 2 - 300, 0, W / 2 + 300, state.target ? 84 : 0]]; // 화면 정보(구역 이름·시간·미니맵·속도·나침반) 자리는 비워 둠
    const list = spatial.items; for (const it of list) it.d = Math.hypot(it.p.pos.x - cx, it.p.pos.z - cz);
    for (const it of [...list].sort((a, b) => a.d - b.d)) { const p = it.p, pin = state.target === p;
      let tier = air ? (it.d < Math.max(140, fly.dist * .4) ? 'mid' : 'far') : it.d < p.r + 38 && !nNear ? 'near' : it.d < 340 ? 'mid' : it.d < 950 || pin ? 'far' : ''; if (tier === 'near') nNear++; // 가까이 단계는 가장 가까운 한 곳만
      if (tier === 'mid' && ++nMid > (air ? 4 : 3)) tier = 'far';
      if (tier === 'far' && !pin && ++nFar > (air ? 28 : 6)) tier = '';
      if (tier && !proj(it)) tier = '';
      if (tier) { const n = p.en.length, w = tier === 'far' ? 8.4 * n + 22 : tier === 'mid' ? Math.max(10 * n, 150) + 16 : Math.max(12.5 * n, 230) + 16, h = tier === 'far' ? 40 : tier === 'mid' ? 108 : 166;
        const r = [it.sx - 8, it.sy - h, it.sx + w, it.sy + 8];
        const hit = (q, i) => (tier !== 'near' || i < 5) && r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]; // 가까이 단계는 다른 이름표는 무시하되 화면 정보 자리는 피함
        if (!pin && placed.some(hit)) tier = ''; else placed.push(r); }
      if (tier !== it.tier) { it.tier = tier; it.el.className = 'sl' + (tier ? ' v ' + tier : '') + (pin ? ' pin' : ''); }
      else if (tier) it.el.classList.toggle('pin', pin);
      if (tier === 'mid' || tier === 'near') { const vis = log.visited[p.id], inside = state.insideZone === p;
        const t = `${p.cat}${vis ? ' — VISITED' : ''}|${fmtM(it.d)}|${inside ? (state.dismissed.has(p.id) ? 'LEAVE THE ZONE TO REOPEN' : 'STOP TO OPEN') : vis ? 'PARK TO REOPEN' : 'PARK TO DISCOVER'}`;
        if (t !== it.txt) { it.txt = t; const [a, b, c] = t.split('|'); it.ct.textContent = a; it.ds.textContent = b; it.pk.textContent = c; } }
    }
    spatial.on = list.filter(it => it.tier);
  }
  for (const it of spatial.on) { if (proj(it)) it.el.style.transform = `translate3d(${it.sx.toFixed(1)}px,${it.sy.toFixed(1)}px,0)`; else if (it.tier) { it.tier = ''; it.el.className = 'sl'; } }
}
// ------------------------------------------------------------ camera
let shake = 0;
const camTmp = new THREE.Vector3();
function updateCamera(dt) {
  const fwd = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const base = new THREE.Vector3(state.x, groundY, state.z);
  let want, look;
  if (state.cam === 0) {
    const back = 6.2 + Math.abs(state.speed) * .08;
    want = base.clone().addScaledVector(fwd, -back).add(new THREE.Vector3(0, 1.95 + Math.abs(state.speed) * .012, 0));
    look = base.clone().addScaledVector(fwd, 8).add(new THREE.Vector3(0, 1.25, 0));
  } else if (state.cam === 1) { // 운전석 (일본 우핸들)
    want = base.clone().addScaledVector(fwd, -.15).addScaledVector(right, .38).add(new THREE.Vector3(0, 1.22, 0));
    look = want.clone().addScaledVector(fwd, 20).add(new THREE.Vector3(0, -.6, 0));
  } else {
    want = base.clone().addScaledVector(fwd, -26).add(new THREE.Vector3(0, 30, 0));
    look = base.clone().addScaledVector(fwd, 10);
  }
  if (startT >= 0 && startT < 1) { startT = Math.min(1, startT + dt * .55); const k = 1 - Math.pow(1 - startT, 3); camPos.lerp(want, k * .25 + .02); }
  else camPos.lerp(want, state.cam === 1 ? 1 : 1 - Math.pow(.0009, dt));
  // 카메라가 건물 속으로 들어가지 않게
  if (state.cam === 0) {
    const from = base.clone().add(new THREE.Vector3(0, 1.6, 0)); const d = camPos.clone().sub(from); const len = d.length();
    const h = castHit(from, d.normalize(), len);
    if (h) camPos.copy(from).addScaledVector(d, Math.max(1.5, h.distance - .6));
  }
  camLook.lerp(look, state.cam === 1 ? 1 : 1 - Math.pow(.0005, dt));
  camera.position.copy(camPos);
  if (shake > 0) { camera.position.add(new THREE.Vector3((Math.random() - .5) * shake, (Math.random() - .5) * shake, 0)); shake = Math.max(0, shake - dt * 2); }
  camera.lookAt(camLook);
  camera.fov = THREE.MathUtils.lerp(camera.fov, state.cam === 1 ? 70 : 58 + Math.abs(state.speed) * .35, .05); camera.updateProjectionMatrix();
  applyOrbit(dt, base);
}

// ------------------------------------------------------------ loop
applyEnv();
const clock = new THREE.Clock();
let frame = 0, perfAcc = 0, perfN = 0;
const _shX = new THREE.Vector3(), _shY = new THREE.Vector3(), _shZ = new THREE.Vector3(), _shF = new THREE.Vector3(), _shUp = new THREE.Vector3(0, 1, 0), _shUpZ = new THREE.Vector3(0, 0, 1), _shPrev = new THREE.Vector3(1e9, 0, 0);
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), .05);
  frame++;
  if (fly.on) { updateFly(dt); }
  else if (state.entering) { updateEntry(dt); }
  else if (!state.driving) { titleCamera(dt); checkReady(); calibrateGround(); }
  else if (state.arriving) { updateArrive(dt); }
  else { updateCar(dt); updateCamera(dt); if (!state.menu && !state.archive) log.time += dt; if (frame % 120 === 0) { log.last = [Math.round(state.x), Math.round(state.z)]; saveLog(); } }
  // sun follows
  const focus = state.driving ? car.position : camera.position;
  const sd = sun.userData.dir || new THREE.Vector3(0, 1, 0);
  { // 그림자 카메라를 그림자 맵 텍셀 격자에 맞춰 이동 → 차·시점이 움직여도 그림자 경계가 떨리거나(깜빡임) 미끄러지지 않음
    const T = 16 * (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x; // 텍셀 16칸(약 2m) 단위로만 이동
    _shZ.copy(sd).normalize(); _shX.crossVectors(Math.abs(_shZ.y) > .99 ? _shUpZ : _shUp, _shZ).normalize(); _shY.crossVectors(_shZ, _shX);
    const fx = Math.round(focus.dot(_shX) / T) * T, fy = Math.round(focus.dot(_shY) / T) * T, fz = focus.dot(_shZ);
    _shF.copy(_shX).multiplyScalar(fx).addScaledVector(_shY, fy).addScaledVector(_shZ, fz); }
  sun.position.copy(_shF).addScaledVector(sd, 400); sun.target.position.copy(_shF); sun.target.updateMatrixWorld();
  sky.position.copy(camera.position);
  { const fh = Math.max(0, camera.position.y - groundY - 12); scene.fog.near = cur.fogN + fh * 1.8; scene.fog.far = cur.fogF + fh * 3.2; } // 주행 높이에서는 그대로, 높이 올라갈수록 멀리까지
  if (rain.visible) { rain.position.set(camera.position.x, camera.position.y - 20, camera.position.z); rain.material.opacity = .25 + Math.random() * .1; rain.position.y -= (performance.now() / 20) % 1.1; }
  { // 높이 올라간 시점(항공뷰·지도 이동)일수록 near를 키워 깊이 정밀도 확보 → 먼 거리 겹친 면의 깜빡임(z-fighting) 감소
    const nr = THREE.MathUtils.clamp((camera.position.y - groundY) * .04, .8, 25);
    if (Math.abs(nr - camera.near) > camera.near * .08) { camera.near = nr; camera.updateProjectionMatrix(); } }
  camera.updateMatrixWorld();
  for (const t of tilesets) t.update();
  if (frame % 30 === 0 && innerWidth > 0 && innerHeight > 0 && (innerWidth !== _vw || innerHeight !== _vh)) dispatchEvent(new Event('resize'));
  if (google.tiles) { google.tiles.update(); if (frame % 120 === 0) updateGoogleAttr(); }
  if (frame % 2 === 0) settleTiles(10);
  if (frame % 15 === 0) adjustSigns(camera.position.x, camera.position.z);
  signGroup.position.y = 0;
  timeU.value = performance.now() / 1000; updateSignals(timeU.value); if (world.canalFx) world.canalFx(timeU.value); if (world.ready) { updateTraffic(dt); if (!CC_LITE) updatePeds(dt); } skyUniforms.sTime.value = timeU.value;
  if (frame % 12 === 0) updateLampLights(camera.position.x, camera.position.z, cur.night);
  if (frame % 10 === 0) { const cp = camera.position; for (const im of world.chunks) { const bs = im.boundingSphere; if (!bs) continue; const d = Math.hypot(bs.center.x - cp.x, bs.center.z - cp.z); im.visible = !im.userData.hide && d - bs.radius < im.userData.cull && (!im.userData.cullMin || d - bs.radius >= im.userData.cullMin); } }
  perfAcc += dt; perfN++; if (perfAcc > 2) { const fps = perfN / perfAcc; perfAcc = 0; perfN = 0; const pr = renderer.getPixelRatio(); if (fps < 30 && pr > 1.0) { renderer.setPixelRatio(Math.max(1.0, pr - .1)); } else if (fps > 55 && pr < Math.min(devicePixelRatio, 1.25)) renderer.setPixelRatio(Math.min(pr + .1, 1.25)); }
  // 그림자 갱신: 그림자 영역이 옮겨간 프레임엔 즉시(옛 영역 그림자가 한두 프레임 남아 깜빡이던 문제), 그 외엔 움직이는 차·교통 반영용으로 3프레임마다
  if (_shPrev.distanceToSquared(_shF) > 1e-6 || frame % 3 === 0) { renderer.shadowMap.needsUpdate = true; _shPrev.copy(_shF); }
  if (!state.cover) renderer.render(scene, camera); // 장소 페이지·아카이브가 화면을 다 덮고 있을 때는 3D를 그리지 않음
  if (state.wantShot) { state.wantShot = false; finishArrive(); }
  if ((state.driving || fly.on) && !state.cover && !state.arriving) updateSpatial();
  if (state.driving && frame % 3 === 0 && !state.cover) {
    const a = drawMap($('miniC'), state.x, state.z, 1.6, 0, false);
  }
  if (state.map && frame % 3 === 0) {
    const cv = $('mapC'); const r = cv.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const c = geo((BOUNDS.n + BOUNDS.s) / 2, (BOUNDS.e + BOUNDS.w) / 2);
    const mpp = 3400 / cv.width * 1.05;
    drawMap(cv, c.x, c.z, Math.max(mpp, 2000 / cv.height), 0, true);
  }
}
// initGoogle(); // 실사(포토그래메트리) 데이터는 근접 시 녹아내린 형태라 사용하지 않음 — 건물은 실측 창호 모델링으로 대체
let _vw = innerWidth, _vh = innerHeight;
loop();
addEventListener('resize', () => {
  if (!innerWidth || !innerHeight) return; _vw = innerWidth; _vh = innerHeight;
  renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  tilesets.forEach(t => t.setResolutionFromRenderer(camera, renderer)); if (google.tiles) google.tiles.setResolutionFromRenderer(camera, renderer);
});
window.__cc = { state, tilesets, colliders, geo, get groundY() { return groundY; }, camera, isWater, WM, toLatLon, world, scene, renderer, propHit, lmAt, settleTiles, peds, traffic, car, signRecs, google, googleCut, facadeUniforms, setGoogle, CUT, mergeHeroGroups, cwD, cwClear, ui: { POIS, log, fly, spatial, openPanel, closePanel, openArchive, closeArchive, startArrive, entryCurve, entryBlocked, drawPoster, titleLook, castHit, startFly, flyToDrive } };
