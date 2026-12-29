import { HudState } from '../common/types';

export const TRANSIT_MOCK_SCENARIOS: HudState[] = [
  {
    mode: 'TRANSIT',
    currentSpeed: 0,
    remainingDistance: 12000,
    remainingTime: 2400,
    currentStep: {
      distance: 400,
      turnType: 'WALK_TO_STATION',
      instruction: '역삼역까지 400m 이동하세요'
    },
    nextStep: {
      distance: 0,
      turnType: 'SUBWAY_LINE_2',
      instruction: '지하철 2호선(내선순환) 탑승'
    }
  },
  {
    mode: 'TRANSIT',
    currentSpeed: 45,
    remainingDistance: 8000,
    remainingTime: 1200,
    currentStep: {
      distance: 3,
      turnType: 'SUBWAY_STATION_REMAINING',
      instruction: '3정거장 남았습니다 (잠실역 방면)'
    }
  },
  {
    mode: 'TRANSIT',
    currentSpeed: 0,
    remainingDistance: 500,
    remainingTime: 300,
    currentStep: {
      distance: 1,
      turnType: 'SUBWAY_EXIT_ALARM',
      instruction: '이번 역은 잠실역입니다. 내리실 문은 오른쪽입니다.'
    }
  },
  {
    mode: 'TRANSIT',
    currentSpeed: 3,
    remainingDistance: 200,
    remainingTime: 120,
    currentStep: {
      distance: 200,
      turnType: 'WALK_TO_DESTINATION',
      instruction: '잠실역 2번 출구로 나가서 200m 직진하세요'
    }
  }
];
