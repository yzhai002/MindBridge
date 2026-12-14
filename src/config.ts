export const BRAND = { name: '心桥', english: 'MindBridge', edition: '教育演示项目', subtitle: '写完，有人接住你。' };
export const PAPER = { width: 520, height: 720, left: 80, right: 80, top: 200, bottom: 80, fontSize: 18, lineHeight: 30, font: '"Diary Serif", "Noto Serif SC", serif' };
export const THEMES = [
  { id: 'garden', name: '花园雾蓝', label: 'GARDEN LETTER', paper: '#fcfaf3', ink: '#454b4b', accent: '#7c969c', tint: '#e3edf0', fontSize: 18 },
  { id: 'cream', name: '奶油花笺', label: 'A LITTLE LETTER', paper: '#fff9eb', ink: '#5b4e46', accent: '#b38c7b', tint: '#f3e8dc', fontSize: 18 },
  { id: 'moon', name: '月光信纸', label: 'UNDER THE MOON', paper: '#f5f5fb', ink: '#48475a', accent: '#9192af', tint: '#e6e5f0', fontSize: 18 },
] as const;
export type ThemeId = typeof THEMES[number]['id'];
export const WEATHER = [ {id:'none',label:'未记录',icon:'minus'}, {id:'sun',label:'晴',icon:'sun'}, {id:'cloud',label:'多云',icon:'cloud'}, {id:'rain',label:'雨',icon:'rain'}, {id:'snow',label:'雪',icon:'snow'} ] as const;
export type Weather = typeof WEATHER[number]['id'];
export const STICKERS = [
  { id: 'bouquet', name: '庭院小花束', width: 76, height: 115, x: 442, y: 548 },
  { id: 'leaf', name: '鼠尾草叶片', width: 56, height: 90, x: 14, y: 548 },
  { id: 'stamp', name: '花园邮票', width: 62, height: 78, x: 428, y: 44 },
  { id: 'tape', name: '雾蓝纸胶带', width: 114, height: 30, x: 24, y: 38 },
  { id: 'moon', name: '晚安月亮', width: 48, height: 54, x: 26, y: 614 },
  { id: 'star', name: '小小星光', width: 44, height: 44, x: 434, y: 620 },
] as const;
export type StickerKind = typeof STICKERS[number]['id'];
export type Sticker = { id: string; kind: StickerKind; x: number; y: number; rotation: number; page: number };
export type PageLine = { text: string; start: number; end: number; width: number; hardBreak: boolean; glyphs: { text: string; x: number; width: number; index: number }[] };
export type LayoutPage = { lines: PageLine[]; start: number; end: number };
export type Diary = { id: string; text: string; theme: ThemeId; weather: Weather; stickers: Sticker[]; createdAt: string; updatedAt: string; savedAt?: string; writingDate: string; timezone: string; timezoneOffset: number; favorite: boolean; pages: LayoutPage[]; deletedAt?: string };
export function localDate(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
export function newDiary(): Diary { const now = new Date(); return { id: crypto.randomUUID(), text:'', theme:'garden', weather:'none', stickers:[], createdAt:now.toISOString(), updatedAt:now.toISOString(), writingDate:localDate(now), timezone:Intl.DateTimeFormat().resolvedOptions().timeZone, timezoneOffset:now.getTimezoneOffset(), favorite:false, pages:[] }; }
export const themeFor = (id: ThemeId) => THEMES.find(t=>t.id===id) || THEMES[0];
