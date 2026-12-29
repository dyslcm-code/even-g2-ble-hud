import { HudState } from '../common/types';

export const WALK_MOCK_SCENARIOS: HudState[] = [
  {
    mode: 'WALK',
    currentSpeed: 4,
    remainingDistance: 800,
    remainingTime: 720,
    currentStep: {
      distance: 150,
      turnType: 'WALK_STRAIGHT',
      instruction: '150m 직진하세요'
    },
    nextStep: {
      distance: 50,
      turnType: 'WALK_LEFT',
      instruction: '횡단보도를 건너 좌측으로 이동하세요'
    }
  },
  {
    mode: 'WALK',
    currentSpeed: 3,
    remainingDistance: 650,
    remainingTime: 600,
    currentStep: {
      distance: 20,
      turnType: 'WALK_LEFT',
      instruction: '횡단보도를 건너세요'
    }
  },
  {
    mode: 'WALK',
    currentSpeed: 5,
    remainingDistance: 500,
    remainingTime: 480,
    currentStep: {
      distance: 500,
      turnType: 'WALK_STRAIGHT',
      instruction: '목적지까지 직진입니다'
    }
  }
];
