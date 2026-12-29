// src/common/types/index.ts

export type NavigationMode = 'CAR' | 'WALK' | 'TRANSIT';

export interface GeoLocation {
  latitude: number;
  longitude: number;
}

export interface NavigationStep {
  distance: number;       // 다음 안내지점까지의 거리 (m)
  turnType: string;       // 회전 방향 (좌회전, 우회전 등)
  instruction: string;    // 상세 안내 문구
  roadName?: string;      // 도로명
}

export interface HudState {
  mode: NavigationMode;
  currentSpeed: number;   // km/h (CAR) or pace (WALK)
  remainingDistance: number;
  remainingTime: number;
  currentStep: NavigationStep;
  nextStep?: NavigationStep;
}

export interface BlePayload {
  header: number;         // 페이로드 헤더
  data: Uint8Array;       // 압축/포맷팅된 렌더링 데이터
  checksum: number;
}

export interface RendererConfig {
  width: 576;
  height: 288;
  colorDepth: 1;          // 단색 (Monochrome)
}
