import { HudState } from '../common/types';

export const CAR_MOCK_SCENARIOS: HudState[] = [
  {
    mode: 'CAR',
    currentSpeed: 60,
    remainingDistance: 5200,
    remainingTime: 600,
    currentStep: {
      distance: 300,
      turnType: 'RIGHT_TURN',
      instruction: '300m 앞 우회전하세요',
      roadName: '강남대로'
    },
    nextStep: {
      distance: 1200,
      turnType: 'GO_STRAIGHT',
      instruction: '1.2km 직진입니다',
      roadName: '테헤란로'
    }
  },
  {
    mode: 'CAR',
    currentSpeed: 40,
    remainingDistance: 4900,
    remainingTime: 580,
    currentStep: {
      distance: 50,
      turnType: 'RIGHT_TURN',
      instruction: '잠시 후 우회전하세요',
      roadName: '테헤란로'
    }
  },
  {
    mode: 'CAR',
    currentSpeed: 0,
    remainingDistance: 4850,
    remainingTime: 575,
    currentStep: {
      distance: 1150,
      turnType: 'GO_STRAIGHT',
      instruction: '1.1km 직진 후 좌회전입니다',
      roadName: '테헤란로'
    }
  },
  {
    mode: 'CAR',
    currentSpeed: 55,
    remainingDistance: 3700,
    remainingTime: 450,
    currentStep: {
      distance: 500,
      turnType: 'LEFT_TURN',
      instruction: '500m 앞 좌회전하세요',
      roadName: '역삼로'
    }
  }
];
