import * as THREE from 'three';
import { TilesRenderer, WGS84_ELLIPSOID, OBJECT_FRAME } from '3d-tiles-renderer/three';
import { ReorientationPlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/three/plugins';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';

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
const IMG = 'https://upload.wikimedia.org/wikipedia/commons/';
const TH = (p, f) => `https://upload.wikimedia.org/wikipedia/commons/thumb/${p}/${f}/1280px-${f}`;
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
 { id:'yatai', area:'NAKASU', ko:'나카스 야타이 거리', ja:'中洲屋台', en:'Nakasu Yatai Stalls', lat:33.5906, lon:130.4060, r:45,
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
   photo:'',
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
];
POIS.forEach(p => { p.pos = geo(p.lat, p.lon); });

const AREAS = [
  { en:'TENJIN', ja:'天神', test: lon => lon < 130.4045 },
  { en:'NAKASU', ja:'中洲', test: lon => lon < 130.4140 },
  { en:'HAKATA', ja:'博多', test: () => true },
];

// ------------------------------------------------------------ renderer / scene
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.5, 9000);
scene.fog = new THREE.Fog(0xc9d3dc, 600, 2600);

// sky dome
const skyUniforms = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, bot: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunCol: { value: new THREE.Color() } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 32, 16), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms,
  vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position.z = gl_Position.w; }`,
  fragmentShader: `uniform vec3 top,mid,bot,sunDir,sunCol; varying vec3 vP;
    void main(){ float h=vP.y; vec3 c = h>0. ? mix(mid, top, pow(clamp(h,0.,1.),.55)) : mix(mid, bot, clamp(-h*6.,0.,1.));
      float s = max(dot(normalize(vP), normalize(sunDir)),0.); c += sunCol*(pow(s,600.)*2.5 + pow(s,8.)*.25);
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

// ------------------------------------------------------------ facade shader
// PLATEAU LOD2는 텍스처가 없어서, 실제 형태 위에 층·창문·색을 셰이더로 입힌다 (건물마다 다른 색, 밤에는 창문 불빛)
const facadeUniforms = { uNight: { value: 0 }, uNeon: { value: new THREE.Vector4() } };
{ // 나카스 네온 구역 (로컬 좌표 박스)
  const a = geo(33.5958, 130.4038), b = geo(33.5895, 130.4092);
  facadeUniforms.uNeon.value.set(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z));
}
let facadeSeed = 0;
function makeFacadeMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .82, metalness: 0 });
  const seed = (facadeSeed++ * 0.6180339) % 1 * 100;
  m.onBeforeCompile = sh => {
    sh.uniforms.uNight = facadeUniforms.uNight;
    sh.uniforms.uNeon = facadeUniforms.uNeon;
    sh.uniforms.uSeed = { value: seed };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float _batchid;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nvarying float vBid;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * normal);\nvBid = _batchid;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight; uniform float uSeed; uniform vec4 uNeon;
varying vec3 vWPos; varying vec3 vWNrm; varying float vBid;
float h11(float n){ return fract(sin(n*127.1+uSeed*3.7)*43758.5453); }
vec3 FAC[6];`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  FAC[0]=vec3(.92,.90,.86); FAC[1]=vec3(.82,.81,.79); FAC[2]=vec3(.88,.82,.73); FAC[3]=vec3(.68,.70,.73); FAC[4]=vec3(.95,.94,.91); FAC[5]=vec3(.76,.71,.65);
  float hb = h11(vBid + 1.0);
  vec3 base = FAC[int(floor(hb*5.999))];
  float wall = 1.0 - smoothstep(.35,.6,abs(vWNrm.y));
  float u = abs(vWNrm.x) > abs(vWNrm.z) ? vWPos.z : vWPos.x;
  float fh = mix(3.2, 4.0, h11(vBid+7.0));
  float fw = mix(1.8, 3.4, h11(vBid+11.0));
  float fy = vWPos.y / fh;
  float wx = fract(u / fw), wy = fract(fy);
  float glassy = step(.78, h11(vBid+3.0));
  float win = step(.17,wx)*step(wx,.83)*step(.3,wy)*step(wy,.82);
  win = mix(win, step(.06,wy)*step(wy,.94), glassy);
  win *= step(4.2, vWPos.y) * wall;
  vec3 glass = mix(vec3(.30,.37,.45), vec3(.64,.72,.80), clamp(wy,0.,1.)*.75);
  vec3 c = mix(base, glass, win * .92);
  float shop = wall * (1.0 - step(4.2, vWPos.y)) * step(.6, vWPos.y);
  c = mix(c, vec3(.20,.22,.24), shop * .7);
  c = mix(c, base * .78, (1.0 - wall));
  c *= mix(.55, 1.0, smoothstep(0.0, 7.0, vWPos.y));
  diffuseColor.rgb *= c;
  float cellId = floor(u / fw) * 13.1 + floor(fy) * 7.3 + vBid;
  float rowOn = step(.35, h11(floor(fy) * 3.7 + vBid * 1.3));
  float lit = step(.62, h11(cellId)) * rowOn * win;
  float shopLit = shop * step(.3, h11(vBid + floor(u/6.0)));
  float neon = step(uNeon.x, vWPos.x) * step(vWPos.x, uNeon.y) * step(uNeon.z, vWPos.z) * step(vWPos.z, uNeon.w);
  vec3 warm = mix(vec3(1.0,.55,.22), vec3(1.0,.78,.55), h11(cellId+5.0));
  float k = floor(h11(vBid+19.0)*4.0);
  vec3 neonC = k < 1.0 ? vec3(1.0,.25,.55) : k < 2.0 ? vec3(.2,.8,1.0) : k < 3.0 ? vec3(1.0,.55,.15) : vec3(.75,.35,1.0);
  float signLit = neon * wall * step(4.0, vWPos.y) * step(vWPos.y, 4.0 + 3.0*fh) * step(.62, h11(floor(vWPos.y/2.2) + vBid*3.1)) * (1.0 - win);
  vec3 nightGlow = warm * lit * (.045 + .075*h11(cellId+2.0)) + vec3(1.0,.72,.45) * shopLit * (.05 + .09*h11(floor(u/6.0)+vBid*1.7)) * step(.18, fract(u/6.0)) * step(fract(u/6.0), .9) * smoothstep(.6, 2.2, vWPos.y) + neonC * signLit * .9 + neonC * shopLit * neon * .16 * step(.18, fract(u/6.0)) * step(fract(u/6.0), .9) * step(1.4, vWPos.y);
  diffuseColor.rgb *= mix(1.0, .45, uNight);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += uNight * nightGlow;`);
  };
  m.customProgramCacheKey = () => 'facade1';
  return m;
}

// ------------------------------------------------------------ PLATEAU tiles
const TILESETS = [
  'https://assets.cms.plateau.reearth.io/assets/bf/d8ff81-ad03-486b-a021-6865e50c3b23/40130_fukuoka-shi_city_2024_citygml_2_op_bldg_3dtiles_40133_chuo-ku_lod2/tileset.json',
  'https://assets.cms.plateau.reearth.io/assets/15/c3e22e-aa0a-411c-b34d-d40035ae940b/40130_fukuoka-shi_city_2024_citygml_2_op_bldg_3dtiles_40132_hakata-ku_lod2/tileset.json',
];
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
  t.addEventListener('load-model', ({ scene: s }) => {
    s.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      if (o.material && o.material.dispose) o.material.dispose();
      o.material = makeFacadeMaterial();
      try { o.geometry.computeBoundsTree(); } catch (e) {}
      colliders.push(o);
    });
  });
  t.addEventListener('dispose-model', ({ scene: s }) => {
    s.traverse(o => { if (o.isMesh) { const i = colliders.indexOf(o); if (i >= 0) colliders.splice(i, 1); try { o.geometry.disposeBoundsTree(); } catch (e) {} } });
  });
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

// ------------------------------------------------------------ ground: 국토지리원 항공사진
const groundGroup = new THREE.Group();
groundGroup.position.y = -0.08;
scene.add(groundGroup);
const groundTiles = [];
const texLoader = new THREE.TextureLoader(); texLoader.setCrossOrigin('anonymous');
function lon2x(lon, z) { return (lon + 180) / 360 * 2 ** z; }
function lat2y(lat, z) { const r = lat * D2R; return (1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * 2 ** z; }
function x2lon(x, z) { return x / 2 ** z * 360 - 180; }
function y2lat(y, z) { const n = Math.PI - 2 * Math.PI * y / 2 ** z; return Math.atan(Math.sinh(n)) / D2R; }
let groundTotal = 0, groundDone = 0;
function addGroundTiles(z, w, e, n, sth, skip) {
  const x0 = Math.floor(lon2x(w, z)), x1 = Math.floor(lon2x(e, z));
  const y0 = Math.floor(lat2y(n, z)), y1 = Math.floor(lat2y(sth, z));
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    if (skip && skip(x, y, z)) continue;
    addGroundTile(x, y, z);
  }
}
(function buildGround() {
  const base = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x5b5e5a }));
  base.position.y = -0.2; base.receiveShadow = true;
  groundGroup.add(base);
  const core = { w: 130.3905, e: 130.4275, n: 33.6008, s: 33.5815 };
  addGroundTiles(18, core.w, core.e, core.n, core.s);
  addGroundTiles(16, 130.370, 130.450, 33.615, 33.567, (x, y, z) => {
    const lw = x2lon(x, z), le = x2lon(x + 1, z), ln = y2lat(y, z), ls = y2lat(y + 1, z);
    return lw >= core.w && le <= core.e && ln <= core.n && ls >= core.s;
  });
  groundTiles.sort((a, b) => a.z - b.z);
})();
function addGroundTile(x, y, z) {
  {
    const nw = geo(y2lat(y, z), x2lon(x, z)), ne = geo(y2lat(y, z), x2lon(x + 1, z));
    const sw = geo(y2lat(y + 1, z), x2lon(x, z)), se = geo(y2lat(y + 1, z), x2lon(x + 1, z));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([nw.x, 0, nw.z, sw.x, 0, sw.z, ne.x, 0, ne.z, se.x, 0, se.z], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 1, 1, 0], 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    const mat = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 1, metalness: 0 });
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.position.y = z === 18 ? 0.02 : 0;
    groundGroup.add(m);
    const rec = { nw, se, img: null, z };
    groundTiles.push(rec);
    groundTotal++;
    texLoader.load(`https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${z}/${x}/${y}.jpg`, tex => {
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
      mat.map = tex; mat.color.set(0xb4b4b4); mat.needsUpdate = true; rec.img = tex.image; groundDone++;
    }, undefined, () => { groundDone++; });
  }
}

// ------------------------------------------------------------ roads: PLATEAU 도로 모델(LOD1, MVT) → 실제 차도 면
const ROAD_MVT = 'https://assets.cms.plateau.reearth.io/assets/91/5013bc-268b-4415-b4e9-10565975ae49/40130_fukuoka-shi_city_2024_citygml_2_op_tran_mvt_lod1/{z}/{x}/{y}.mvt';
const roadPolys = []; // [{outer:[[e,n],...], holes:[...]}] 지도용
const roadMat = new THREE.MeshStandardMaterial({ color: 0x45484d, roughness: .92, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
const roadUniforms = { uNight: facadeUniforms.uNight };
roadMat.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRW = (modelMatrix*vec4(position,1.)).xyz;');
  sh.uniforms.uNight = roadUniforms.uNight;
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRW;\nuniform float uNight;\nfloat rh(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}')
    .replace('#include <color_fragment>', '#include <color_fragment>\n float n = rh(floor(vRW.xz*3.)); float n2 = rh(floor(vRW.xz*.25)); diffuseColor.rgb *= .9 + n*.08 + n2*.07;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n { vec2 c = vRW.xz/26.; vec2 f = fract(c)-.5; float d = length(f*26.); float pool = (1.-smoothstep(2.,11.,d)) * step(.25, rh(floor(c))); totalEmissiveRadiance += uNight * vec3(1.,.68,.38) * pool * .16; }');
};
let roadsReady = 0, roadsTotal = 0;
const o0 = geo(ORIGIN.lat, ORIGIN.lon);
function en(p) { const d = p.clone().sub(o0); return [d.dot(E_DIR), d.dot(N_DIR)]; }
async function loadRoads() {
  let VectorTile, Pbf;
  try {
    VectorTile = (await import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm')).VectorTile;
    Pbf = (await import('https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm')).default;
  } catch (e) { console.warn('road libs', e); return; }
  const z = 16;
  const x0 = Math.floor(lon2x(130.3880, z)), x1 = Math.floor(lon2x(130.4300, z));
  const y0 = Math.floor(lat2y(33.6030, z)), y1 = Math.floor(lat2y(33.5795, z));
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  roadsTotal = jobs.length;
  await Promise.all(jobs.map(async ([x, y]) => {
    try {
      const buf = await (await fetch(ROAD_MVT.replace('{z}', z).replace('{x}', x).replace('{y}', y))).arrayBuffer();
      const vt = new VectorTile(new Pbf(buf));
      const L = vt.layers.Road; if (!L) { roadsReady++; return; }
      const pos = [];
      for (let i = 0; i < L.length; i++) {
        const gj = L.feature(i).toGeoJSON(x, y, z);
        const polys = gj.geometry.type === 'Polygon' ? [gj.geometry.coordinates] : gj.geometry.type === 'MultiPolygon' ? gj.geometry.coordinates : [];
        for (const poly of polys) {
          const rings = poly.map(r => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r).map(([lo, la]) => geo(la, lo)));
          const contour = rings[0].map(p => new THREE.Vector2(p.x, p.z));
          const holes = rings.slice(1).map(r => r.map(p => new THREE.Vector2(p.x, p.z)));
          if (contour.length < 3) continue;
          let tris;
          try { tris = THREE.ShapeUtils.triangulateShape(contour, holes); } catch (e) { continue; }
          const all = contour.concat(...holes);
          for (const t of tris) for (const k of t) pos.push(all[k].x, 0, all[k].y);
          roadPolys.push({ outer: rings[0].map(en), holes: rings.slice(1).map(r => r.map(en)) });
        }
      }
      if (pos.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
        g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        // 삼각형 방향을 위로 통일
        const P = g.attributes.position.array;
        for (let i = 0; i < P.length; i += 9) {
          const ax = P[i + 3] - P[i], az = P[i + 5] - P[i + 2], bx = P[i + 6] - P[i], bz = P[i + 8] - P[i + 2];
          if (az * bx - ax * bz < 0) { for (let k = 0; k < 3; k++) { const t = P[i + 3 + k]; P[i + 3 + k] = P[i + 6 + k]; P[i + 6 + k] = t; } }
        }
        const m = new THREE.Mesh(g, roadMat); m.position.y = 0.07; m.receiveShadow = true;
        groundGroup.add(m);
      }
    } catch (e) { console.warn('road tile', x, y, e); }
    roadsReady++;
  }));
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
// 강·바다 차단 마스크 (GSI 벡터타일 waterarea − 도로/교량)
const waterPolys = [];
const WM = { mpp: 2.5, w: 0, h: 0, data: null, e0: 0, n0: 0 };
async function loadWater() {
  try {
    const VectorTile = (await import('https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm')).VectorTile;
    const Pbf = (await import('https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm')).default;
    const z = 16, jobs = [];
    for (let x = Math.floor(lon2x(130.3880, z)); x <= Math.floor(lon2x(130.4300, z)); x++)
      for (let y = Math.floor(lat2y(33.6030, z)); y <= Math.floor(lat2y(33.5795, z)); y++) jobs.push([x, y]);
    await Promise.all(jobs.map(async ([x, y]) => {
      try {
        const vt = new VectorTile(new Pbf(await (await fetch(`https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/${z}/${x}/${y}.pbf`)).arrayBuffer()));
        const L = vt.layers.waterarea; if (!L) return;
        for (let i = 0; i < L.length; i++) {
          const gj = L.feature(i).toGeoJSON(x, y, z);
          const polys = gj.geometry.type === 'Polygon' ? [gj.geometry.coordinates] : gj.geometry.type === 'MultiPolygon' ? gj.geometry.coordinates : [];
          for (const poly of polys) waterPolys.push(poly.map(r => r.map(([lo, la]) => en(geo(la, lo)))));
        }
      } catch (e) {}
    }));
  } catch (e) { console.warn('water', e); }
}
function buildWaterMask() {
  if (!waterPolys.length) return;
  const a = en(geo(33.6030, 130.3880)), b = en(geo(33.5795, 130.4300));
  WM.e0 = a[0]; WM.n0 = a[1];
  WM.w = Math.ceil((b[0] - a[0]) / WM.mpp); WM.h = Math.ceil((a[1] - b[1]) / WM.mpp);
  const c = document.createElement('canvas'); c.width = WM.w; c.height = WM.h;
  const g = c.getContext('2d');
  const tp = ([e, n]) => [(e - WM.e0) / WM.mpp, (WM.n0 - n) / WM.mpp];
  const fillRings = rings => { g.beginPath(); for (const ring of rings) { ring.forEach((q, i) => { const [x, y] = tp(q); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); } g.fill('evenodd'); };
  g.fillStyle = '#f00'; for (const p of waterPolys) fillRings(p);
  g.fillStyle = '#0f0'; for (const p of roadPolys) fillRings([p.outer, ...p.holes]);
  const d = g.getImageData(0, 0, WM.w, WM.h).data;
  let m = new Uint8Array(WM.w * WM.h); for (let i = 0; i < m.length; i++) m[i] = d[i * 4] > 128 ? 1 : 0;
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
Promise.all([loadRoads(), loadWater()]).then(buildWaterMask);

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
  const hl = new THREE.SpotLight(0xfff1d6, 0, 55, .42, .85, 1.4); hl.position.set(0, .8, 2.2); hl.target.position.set(0, -.6, 16);
  car.add(hl, hl.target); car.headlight = hl;
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 4.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: .35, depthWrite: false }));
  shadow.position.y = .03; car.add(shadow);
  return car;
}
const car = makeCar();
car.visible = false;
scene.add(car);

const state = { x: 0, z: 0, heading: 0, speed: 0, steer: 0, gear: 1, driving: false, panel: null, map: false, menu: false, cam: 0, target: null, lastSafe: null, stopT: 0, insideZone: null, dismissed: new Set(), fading: false };
const keys = {};

// ------------------------------------------------------------ POI markers
const poiGroup = new THREE.Group(); scene.add(poiGroup);
function labelSprite(text, sub) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(11,13,16,.78)'; g.fillRect(0, 18, 512, 92);
  g.fillStyle = '#ff6a2b'; g.fillRect(0, 18, 8, 92);
  g.fillStyle = '#f3f1ec'; g.font = '700 40px Pretendard, sans-serif'; g.fillText(text, 30, 66);
  g.fillStyle = 'rgba(243,241,236,.6)'; g.font = '400 24px "Zen Kaku Gothic New", sans-serif'; g.fillText(sub, 30, 98);
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, depthTest: false, transparent: true, fog: false }));
  sp.scale.set(24, 6, 1); sp.renderOrder = 10;
  return sp;
}
const beamMat = new THREE.MeshBasicMaterial({ color: 0xff6a2b, transparent: true, opacity: .32, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
const ringMat = new THREE.MeshBasicMaterial({ color: 0xff6a2b, transparent: true, opacity: .32, depthWrite: false, side: THREE.DoubleSide });
for (const p of POIS) {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.9, .9, 120, 12, 1, true), beamMat); beam.position.y = 60; g.add(beam);
  const ring = new THREE.Mesh(new THREE.RingGeometry(6.2, 6.4, 64).rotateX(-Math.PI / 2), ringMat); ring.position.y = .15; g.add(ring);
  const lbl = labelSprite(p.ko, p.ja); lbl.position.y = 128; g.add(lbl);
  g.position.copy(p.pos);
  p.marker = g; p.label = lbl;
  poiGroup.add(g);
}

// ------------------------------------------------------------ environment presets
const TIMES = [
  { name:'MORNING', clock:'07:30', top:0x7fa6d6, mid:0xe7d9c7, bot:0x9aa3a8, fog:0xd9d6cf, hemi:[0xe8eef5, 0x6a6256, 1.45], sun:[0xffe2c0, 2.4], el:14, az:100, exp:1.08, night:0 },
  { name:'DAY', clock:'12:40', top:0x3f74c4, mid:0xbfd3e6, bot:0x9aa3a8, fog:0xc9d6e2, hemi:[0xe3edf8, 0x6a6256, 1.7], sun:[0xfffaf0, 2.8], el:58, az:160, exp:1.1, night:0 },
  { name:'SUNSET', clock:'17:20', top:0x34507f, mid:0xe7a982, bot:0x6d6262, fog:0xb9a39a, hemi:[0xd9cfd0, 0x4a4450, 1.3], sun:[0xffa868, 2.3], el:9, az:250, exp:1.05, night:.35 },
  { name:'NIGHT', clock:'21:10', top:0x070a14, mid:0x2a3350, bot:0x1a1d2a, fog:0x141826, hemi:[0x4a5a80, 0x15121a, .75], sun:[0x9fb4ff, .45], el:40, az:200, exp:1.0, night:1 },
];
const WX = [{ name:'CLEAR', fogMul:1, dim:1 }, { name:'CLOUDY', fogMul:.55, dim:.72 }, { name:'RAIN', fogMul:.35, dim:.55 }];
let timeIdx = 1, wxIdx = 0;
const cur = { night: 0 };
function sunDirFrom(el, az) { const e = el * D2R, a = az * D2R; return new THREE.Vector3().addScaledVector(E_DIR, Math.sin(a) * Math.cos(e)).addScaledVector(N_DIR, Math.cos(a) * Math.cos(e)).add(new THREE.Vector3(0, Math.sin(e), 0)).normalize(); }
function applyEnv() {
  const t = TIMES[timeIdx], w = WX[wxIdx];
  const grey = new THREE.Color(0x8a9097);
  const mixW = c => new THREE.Color(c).lerp(grey.clone().multiplyScalar(t.night ? .25 : 1), 1 - w.dim);
  skyUniforms.top.value.copy(mixW(t.top)); skyUniforms.mid.value.copy(mixW(t.mid)); skyUniforms.bot.value.copy(mixW(t.bot));
  const sd = sunDirFrom(t.el, t.az);
  skyUniforms.sunDir.value.copy(sd); skyUniforms.sunCol.value.set(t.sun[0]).multiplyScalar(t.night ? 0 : w.dim * w.dim);
  scene.fog.color.copy(mixW(t.fog));
  scene.fog.near = 500 * w.fogMul; scene.fog.far = (t.night ? 1800 : 2800) * w.fogMul;
  hemi.color.set(t.hemi[0]); hemi.groundColor.set(t.hemi[1]); hemi.intensity = t.hemi[2] * (0.75 + .25 * w.dim);
  sun.color.set(t.sun[0]); sun.intensity = t.sun[1] * w.dim * w.dim;
  sun.userData.dir = sd;
  renderer.toneMappingExposure = t.exp;
  cur.night = t.night;
  car.headlight.intensity = t.night > .5 ? 160 : (t.night > 0 || wxIdx === 2 ? 60 : 0);
  car.lightM.emissiveIntensity = t.night > 0 ? 3 : 1.2;
  car.tailM.emissiveIntensity = t.night > 0 ? 2.2 : .8;
  beamMat.opacity = t.night ? .55 : .3;
  rain.visible = wxIdx === 2;
  $('envTime').textContent = t.name; $('envWx').textContent = w.name; $('envClock').textContent = t.clock;
  document.querySelectorAll('#segTime button').forEach(b => b.classList.toggle('on', +b.dataset.v === timeIdx));
  document.querySelectorAll('#segWx button').forEach(b => b.classList.toggle('on', +b.dataset.v === wxIdx));
  facadeUniforms.uNight.value = t.night;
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
  const h = ray.intersectObjects(tileGroups, true);
  return h.length ? h[0] : null;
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
const CODEMAP = { KeyW:'w', KeyA:'a', KeyS:'s', KeyD:'d', KeyC:'c', KeyM:'m', KeyT:'t', KeyR:'r', Space:' ', ShiftLeft:'shift', ShiftRight:'shift', Escape:'escape', Enter:'enter', ArrowUp:'arrowup', ArrowDown:'arrowdown', ArrowLeft:'arrowleft', ArrowRight:'arrowright' };
const keyOf = e => CODEMAP[e.code] || (e.key || '').toLowerCase();
addEventListener('keydown', e => {
  const k = keyOf(e);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys[k] = true;
  if (!state.driving) return;
  if (k === 'escape') { if (state.panel) closePanel(); else if (state.map) toggleMap(false); else toggleMenu(); }
  if (state.menu) return;
  if (k === 'c') state.cam = (state.cam + 1) % 3;
  if (k === 'm') toggleMap();
  if (k === 't') { timeIdx = (timeIdx + 1) % 4; applyEnv(); }
  if (k === 'r' && !state.panel) resetCar();
  if (k === 'enter' && state.panel) closePanel();
});
addEventListener('keyup', e => { keys[keyOf(e)] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// ------------------------------------------------------------ title camera / start
let titleT = 0, startT = -1;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
function titleCamera(dt) {
  titleT += dt * 0.035;
  const c = geo(33.5912, 130.4068);
  camera.position.set(c.x + Math.cos(titleT) * 420, groundY + 210, c.z + Math.sin(titleT) * 420);
  camera.lookAt(c.x, groundY + 30, c.z);
}
function setLoad(p, txt) { $('loadbar').firstElementChild.style.width = (p * 100).toFixed(0) + '%'; $('loadtxt').textContent = txt; }

let ready = false;
function checkReady() {
  const gp = groundTotal ? groundDone / groundTotal : 0;
  const tilesBusy = tilesets.some(t => t.stats && (t.stats.downloading + t.stats.parsing) > 0);
  const p = Math.min(1, gp * .5 + Math.min(colliders.length / 300, 1) * .5);
  if (!ready) setLoad(p, `PLATEAU 3D 건물 ${colliders.length.toLocaleString()} 블록 · 항공사진 ${groundDone}/${groundTotal}`);
  if (!ready && gp > .85 && colliders.length > 150) {
    ready = true; setLoad(1, '준비 완료 — 3D都市モデル by PLATEAU');
    $('btnStart').disabled = false;
  }
}

function startDriving() {
  initAudio(); if (audio && audio.ctx.state === 'suspended') audio.ctx.resume();
  calibrateGround();
  const sp = findSpawn(33.5899, 130.3994);
  state.x = sp.x; state.z = sp.z;
  // 북쪽(와타나베도리를 따라 텐진 교차로 방향)
  state.heading = Math.atan2(N_DIR.x, N_DIR.z);
  state.speed = 0; state.driving = true; state.lastSafe = { x: state.x, z: state.z, h: state.heading };
  car.visible = true;
  $('title').style.opacity = 0; setTimeout(() => $('title').classList.add('hidden'), 900);
  $('credit').classList.add('hidden');
  $('hud').classList.add('on');
  startT = 0;
  camPos.copy(camera.position);
  setTimeout(() => { $('hint').style.opacity = 0; }, 9000);
  log.sessionStart = performance.now();
}
$('btnStart').onclick = startDriving;
$('btnLog').onclick = () => { renderMenuStats(); toggleMenu(true); };

function resetCar() {
  const s = state.lastSafe || findSpawn(33.5899, 130.3994);
  fadeTo(() => { state.x = s.x; state.z = s.z; state.heading = s.h ?? state.heading; state.speed = 0; });
}
function fadeTo(fn) {
  if (state.fading) return; state.fading = true;
  $('fade').style.opacity = 1;
  setTimeout(() => { fn(); $('fade').style.opacity = 0; setTimeout(() => state.fading = false, 450); }, 480);
}

// ------------------------------------------------------------ travel log
const log = (() => { let d = {}; try { d = JSON.parse(localStorage.getItem('cc_log') || '{}'); } catch (e) {} return Object.assign({ visited: {}, dist: 0, time: 0 }, d); })();
function saveLog() { try { localStorage.setItem('cc_log', JSON.stringify({ visited: log.visited, dist: log.dist, time: log.time })); } catch (e) {} }
function renderMenuStats() {
  $('stDist').textContent = (log.dist / 1000).toFixed(1);
  $('stTime').textContent = Math.floor(log.time / 60);
  $('stVisit').textContent = Object.keys(log.visited).length + ' / ' + POIS.length;
}

// ------------------------------------------------------------ panel
function openPanel(p) {
  state.panel = p;
  const first = !log.visited[p.id];
  log.visited[p.id] = log.visited[p.id] || Date.now(); saveLog();
  $('pPh').style.backgroundImage = p.photo ? `linear-gradient(180deg,rgba(0,0,0,.35),rgba(0,0,0,0) 30%),url("${p.photo}")` : 'linear-gradient(135deg,#1f2a36,#3a2a24)';
  $('pCap').textContent = p.photo ? 'Photo: Wikimedia Commons' : '';
  $('pArea').textContent = p.area;
  const d = new Date(log.visited[p.id]);
  $('pStamp').innerHTML = `VISITED<br>${p.area}<br>${d.getMonth() + 1}.${d.getDate()}`;
  $('pTitle').textContent = p.ko; $('pJa').textContent = p.ja; $('pEn').textContent = p.en;
  $('pDesc').textContent = p.desc;
  $('pDo').innerHTML = p.todo.map(t => `<li>${t.replace(/[<>&]/g, '')}</li>`).join('');
  const rows = [['주소', p.addr], ['영업시간', p.hours]];
  $('pInfo').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('') + (p.url ? `<dt>공식 사이트</dt><dd><a href="${p.url}" target="_blank" rel="noopener">${p.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a></dd>` : '');
  $('panel').classList.add('on');
  $('prompt').classList.remove('on');
  if (state.target === p) state.target = null;
  if (first) renderMenuStats();
}
function closePanel() {
  if (!state.panel) return;
  state.dismissed.add(state.panel.id);
  state.panel = null; $('panel').classList.remove('on');
}
$('pGo').onclick = closePanel;
$('pMap').onclick = () => { closePanel(); toggleMap(true); };

// ------------------------------------------------------------ map
function toggleMap(v) {
  state.map = v ?? !state.map;
  $('map').classList.toggle('on', state.map);
  if (state.map) renderPoiList();
}
function renderPoiList() {
  $('poiList').innerHTML = ['TENJIN', 'NAKASU', 'HAKATA'].map(a => `<p class="sub" style="margin:18px 0 4px;color:var(--ink);font:700 11px Archivo,sans-serif;letter-spacing:.14em">${a}</p>` +
    POIS.filter(p => p.area === a).map(p => `<button class="poi ${log.visited[p.id] ? 'v' : ''} ${state.target === p ? 't' : ''}" data-id="${p.id}"><span>${p.ko}<small class="jp">${p.ja}</small></span><i>${state.target === p ? 'TARGET' : log.visited[p.id] ? 'VISITED' : ''}</i></button>`).join('')).join('');
  $('poiList').querySelectorAll('.poi').forEach(b => b.onclick = () => { const p = POIS.find(q => q.id === b.dataset.id); state.target = state.target === p ? null : p; renderPoiList(); });
}
$('mapC').addEventListener('click', e => {
  const r = e.target.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bd = 26;
  for (const p of POIS) { const s = mapView.toScreen(p.pos); const d = Math.hypot(s.x - mx, s.y - my); if (d < bd) { bd = d; best = p; } }
  if (best) { state.target = state.target === best ? null : best; renderPoiList(); }
});

// 지도 그리기 (항공사진 타일 재사용) — 북쪽이 위
const mapView = { toScreen: () => ({ x: 0, y: 0 }) };
function drawMap(cv, cx, cz, metersPerPx, rotate, full) {
  const g = cv.getContext('2d'); const W = cv.width, H = cv.height;
  g.save(); g.fillStyle = '#16181c'; g.fillRect(0, 0, W, H);
  const o = geo(ORIGIN.lat, ORIGIN.lon);
  const toS = p => { const d = p.clone().sub(o); const e = d.dot(E_DIR) - ((new THREE.Vector3(cx, 0, cz)).sub(o).dot(E_DIR)); const n = d.dot(N_DIR) - ((new THREE.Vector3(cx, 0, cz)).sub(o).dot(N_DIR)); return { x: e / metersPerPx, y: -n / metersPerPx }; };
  g.translate(W / 2, H / 2);
  if (rotate) g.rotate(rotate);
  for (const t of groundTiles) {
    if (!t.img) continue;
    const a = toS(t.nw), b = toS(t.se);
    if (Math.max(a.x, b.x) < -W || Math.min(a.x, b.x) > W || Math.max(a.y, b.y) < -H || Math.min(a.y, b.y) > H) continue;
    g.drawImage(t.img, a.x, a.y, b.x - a.x + .6, b.y - a.y + .6);
  }
  g.fillStyle = 'rgba(11,13,16,.62)'; g.fillRect(-W, -H, W * 2, H * 2);
  if (RC.ready) { const a = toS(geo(33.6030, 130.3880)); g.globalAlpha = .55; g.drawImage(roadCanvas, a.x, a.y, roadCanvas.width * RC.mpp / metersPerPx, roadCanvas.height * RC.mpp / metersPerPx); g.globalAlpha = 1; }
  // bounds
  const bnw = toS(geo(BOUNDS.n, BOUNDS.w)), bse = toS(geo(BOUNDS.s, BOUNDS.e));
  g.strokeStyle = 'rgba(255,106,43,.7)'; g.setLineDash([6, 5]); g.lineWidth = full ? 2 : 1.5; g.strokeRect(bnw.x, bnw.y, bse.x - bnw.x, bse.y - bnw.y); g.setLineDash([]);
  // POIs
  const placed = full ? POIS.map(p => { const s = toS(p.pos); return { x: s.x - 8, y: s.y - 8, w: 16, h: 16 }; }) : [];
  for (const p of POIS) {
    const s = toS(p.pos); const v = log.visited[p.id];
    g.save(); g.translate(s.x, s.y); if (rotate) g.rotate(-rotate);
    g.fillStyle = state.target === p ? '#ff6a2b' : v ? '#f3f1ec' : 'rgba(243,241,236,.0)';
    g.strokeStyle = state.target === p ? '#ff6a2b' : '#f3f1ec'; g.lineWidth = 2;
    g.beginPath(); g.arc(0, 0, full ? 7 : 5, 0, 7); g.fill(); g.stroke();
    g.restore();
    if (full) {
      g.font = '600 13px Pretendard, sans-serif';
      const tw = g.measureText(p.ko).width + 12, th = 20;
      const cands = [[12, -10], [-12 - tw, -10], [-tw / 2, -32], [-tw / 2, 12], [12, -30], [12, 10], [-12 - tw, -30], [-12 - tw, 10]];
      let best = cands[0], bestHit = 1e9;
      for (const [ox, oy] of cands) {
        const r = { x: s.x + ox, y: s.y + oy, w: tw, h: th };
        let hit = 0;
        for (const q of placed) { const ix = Math.max(0, Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x)), iy = Math.max(0, Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y)); hit += ix * iy; }
        if (hit < bestHit) { bestHit = hit; best = [ox, oy]; if (!hit) break; }
      }
      const r = { x: s.x + best[0], y: s.y + best[1], w: tw, h: th }; placed.push(r);
      g.fillStyle = 'rgba(11,13,16,.78)'; g.fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle = state.target === p ? '#ff6a2b' : '#f3f1ec'; g.fillText(p.ko, r.x + 6, r.y + 14.5);
    }
  }
  // area labels (full)
  if (full) {
    g.font = '800 22px Archivo, sans-serif'; g.fillStyle = 'rgba(243,241,236,.5)';
    for (const [t, la, lo] of [['TENJIN', 33.5925, 130.3975], ['NAKASU', 33.5968, 130.4082], ['HAKATA', 33.5925, 130.4185]]) { const s = toS(geo(la, lo)); g.fillText(t, s.x - 40, s.y); }
  }
  // car
  const cs = toS(new THREE.Vector3(state.x, 0, state.z));
  g.save(); g.translate(cs.x, cs.y); if (rotate) g.rotate(-rotate);
  const fwd = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));
  const ang = Math.atan2(fwd.dot(E_DIR), fwd.dot(N_DIR));
  g.rotate(ang);
  g.fillStyle = '#ff6a2b'; g.strokeStyle = '#0b0d10'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -11); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.stroke(); g.fill();
  g.restore();
  g.restore();
  if (full) mapView.toScreen = p => { const s = toS(p); const k = cv.clientWidth / W; return { x: (s.x + W / 2) * k, y: (s.y + H / 2) * k }; };
  return ang;
}

// ------------------------------------------------------------ menu
function toggleMenu(v) {
  state.menu = v ?? !state.menu;
  $('menu').classList.toggle('on', state.menu);
  if (state.menu) renderMenuStats();
}
$('mResume').onclick = () => toggleMenu(false);
$('mReset').onclick = () => { toggleMenu(false); if (state.driving) resetCar(); };
document.querySelectorAll('#segTime button').forEach(b => b.onclick = () => { timeIdx = +b.dataset.v; applyEnv(); });
document.querySelectorAll('#segWx button').forEach(b => b.onclick = () => { wxIdx = +b.dataset.v; applyEnv(); });
document.querySelectorAll('#segSnd button').forEach(b => b.onclick = () => { soundOn = b.dataset.v === '1'; document.querySelectorAll('#segSnd button').forEach(x => x.classList.toggle('on', x === b)); });
document.querySelector('#segSnd button[data-v="1"]').classList.add('on');

// ------------------------------------------------------------ driving update
const MAX_F = 16.7, MAX_BOOST = 25, MAX_R = 6;
function updateCar(dt) {
  const frozen = state.panel || state.map || state.menu || state.fading;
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
  log.dist += step;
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
  car.position.set(state.x, groundY, state.z);
  car.rotation.set(0, state.heading, 0);
  car.children[0].rotation.z = 0;
  const pitch = THREE.MathUtils.clamp(-(up ? .012 : 0) + (brake || (down && v > 0) ? .02 : 0), -.03, .03);
  car.rotation.x = THREE.MathUtils.lerp(car.rotation.x, pitch, .1);
  car.rotation.z = THREE.MathUtils.lerp(car.rotation.z || 0, -state.steer * Math.min(Math.abs(v) / 16, 1) * .035, .1);
  for (let i = 0; i < 4; i++) { const w = car.wheels[i]; w.children.forEach(c => c.rotation.x += v * dt / .36); if (i < 2) w.rotation.y = state.steer * .45; }
  car.tailM.emissiveIntensity = (brake || (down && v > .3)) ? 4 : (cur.night ? 2.2 : .8);
  updateAudio(throttle);
  // HUD
  $('spd').textContent = Math.round(Math.abs(v) * 3.6);
  $('gR').classList.toggle('on', v < -.1); $('gD').classList.toggle('on', v >= -.1);
  const ll = toLatLon(car.position);
  const area = AREAS.find(a => a.test(ll.lon));
  if ($('area').dataset.a !== area.en) { $('area').dataset.a = area.en; $('area').querySelector('.en').textContent = area.en; $('area').querySelector('.ja').textContent = area.ja; }
  // POI zones
  let zone = null;
  for (const p of POIS) { const d = Math.hypot(p.pos.x - state.x, p.pos.z - state.z); p.dist = d; if (d < p.r && (!zone || d < zone.dist)) zone = p; }
  if (zone !== state.insideZone) { if (state.insideZone) state.dismissed.delete(state.insideZone.id); state.insideZone = zone; state.stopT = 0; }
  if (zone && !state.panel) {
    $('prompt').classList.add('on');
    $('promptTxt').textContent = state.dismissed.has(zone.id) ? `${zone.ko} · 다시 보려면 구역을 나갔다 오세요` : `${zone.ko} 방문 구역 · 차를 세우면 정보가 열립니다`;
    if (Math.abs(v) < .4 && !state.dismissed.has(zone.id)) { state.stopT += dt; if (state.stopT > .7) openPanel(zone); } else state.stopT = 0;
  } else $('prompt').classList.remove('on');
  // nav
  if (state.target) {
    const t = state.target; const dx = t.pos.x - state.x, dz = t.pos.z - state.z;
    const ang = Math.atan2(dx, dz) - state.heading;
    $('navarrow').classList.add('on');
    $('navarrow').querySelector('svg').style.transform = `rotate(${-ang}rad)`;
    $('navName').textContent = t.ko; $('navDist').textContent = Math.round(Math.hypot(dx, dz));
  } else $('navarrow').classList.remove('on');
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
    const back = 8.5 + Math.abs(state.speed) * .12;
    want = base.clone().addScaledVector(fwd, -back).add(new THREE.Vector3(0, 3.1 + Math.abs(state.speed) * .02, 0));
    look = base.clone().addScaledVector(fwd, 5).add(new THREE.Vector3(0, 1.3, 0));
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
}

// ------------------------------------------------------------ loop
applyEnv();
const clock = new THREE.Clock();
let frame = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), .05);
  frame++;
  if (!state.driving) { titleCamera(dt); checkReady(); calibrateGround(); }
  else { updateCar(dt); updateCamera(dt); if (!state.menu) log.time += dt; if (frame % 120 === 0) saveLog(); }
  // sun follows
  const focus = state.driving ? car.position : camera.position;
  const sd = sun.userData.dir || new THREE.Vector3(0, 1, 0);
  sun.position.copy(focus).addScaledVector(sd, 400); sun.target.position.copy(focus); sun.target.updateMatrixWorld();
  sky.position.copy(camera.position);
  if (rain.visible) { rain.position.set(camera.position.x, camera.position.y - 20, camera.position.z); rain.material.opacity = .25 + Math.random() * .1; rain.position.y -= (performance.now() / 20) % 1.1; }
  // label scaling & visibility
  for (const p of POIS) {
    const d = camera.position.distanceTo(p.pos);
    p.label.visible = d < 1400; p.label.position.y = state.driving ? Math.min(128, 22 + d * .09) : 128;
    const s = THREE.MathUtils.clamp(d * .022, 5, 30); p.label.scale.set(s * 4, s, 1);
    p.marker.children[1].scale.setScalar(p.r / 6.4);
  }
  camera.updateMatrixWorld();
  for (const t of tilesets) t.update();
  if (frame % 3 === 0) renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  if (state.driving && frame % 3 === 0) {
    const a = drawMap($('miniC'), state.x, state.z, 1.6, 0, false);
  }
  if (state.map && frame % 3 === 0) {
    const cv = $('mapC'); const r = cv.getBoundingClientRect();
    if (cv.width !== Math.round(r.width)) { cv.width = Math.round(r.width); cv.height = Math.round(r.height); }
    const c = geo((BOUNDS.n + BOUNDS.s) / 2, (BOUNDS.e + BOUNDS.w) / 2);
    const mpp = 3400 / cv.width * 1.05;
    drawMap(cv, c.x, c.z, Math.max(mpp, 2000 / cv.height), 0, true);
  }
}
loop();
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  tilesets.forEach(t => t.setResolutionFromRenderer(camera, renderer));
});
window.__cc = { state, tilesets, colliders, geo, get groundY() { return groundY; }, camera, isWater, WM, toLatLon };
