import { CompactHudFrame } from '../hud/payload';

export interface MockScenarioStep {
  label: string;
  frame: CompactHudFrame;
}

export const MOCK_SCENARIOS: MockScenarioStep[] = [
  // CAR (4 steps)
  {
    label: '300m 앞 우회전하세요',
    frame: { mode: 'CAR', turn: 'RIGHT_TURN', primary: '60km/h 강남대로', distanceM: 300, remainM: 5200, remainSec: 600 },
  },
  {
    label: '잠시 후 우회전하세요',
    frame: { mode: 'CAR', turn: 'RIGHT_TURN', primary: '40km/h 테헤란로', distanceM: 50, remainM: 4900, remainSec: 540 },
  },
  {
    label: '1.1km 직진 후 좌회전입니다',
    frame: { mode: 'CAR', turn: 'GO_STRAIGHT', primary: '0km/h 테헤란로', distanceM: 1150, remainM: 4850, remainSec: 540 },
  },
  {
    label: '500m 앞 좌회전하세요',
    frame: { mode: 'CAR', turn: 'LEFT_TURN', primary: '55km/h 역삼로', distanceM: 500, remainM: 3700, remainSec: 420 },
  },

  // WALK (3 steps)
  {
    label: '150m 직진하세요',
    frame: { mode: 'WALK', turn: 'WALK_STRAIGHT', primary: '4km/h', distanceM: 150, remainM: 800, remainSec: 720 },
  },
  {
    label: '횡단보도를 건너세요',
    frame: { mode: 'WALK', turn: 'WALK_LEFT', primary: '3km/h', distanceM: 20, remainM: 650, remainSec: 600 },
  },
  {
    label: '목적지까지 직진입니다',
    frame: { mode: 'WALK', turn: 'WALK_STRAIGHT', primary: '5km/h', distanceM: 500, remainM: 500, remainSec: 480 },
  },

  // TRANSIT (4 steps — stationsLeft / exitAlarm 분리, CMD/INFO 중복 제거)
  {
    label: '역삼역까지 400m 이동하세요',
    frame: { mode: 'TRANSIT', turn: 'WALK_TO_STATION', primary: '역삼역', distanceM: 400, remainM: 12000, remainSec: 2400 },
  },
  {
    label: '3정거장 남았습니다 (잠실역 방면)',
    frame: { mode: 'TRANSIT', turn: 'SUBWAY_STATION_REMAINING', primary: '2호선 잠실역 방면', stationsLeft: 3, exitAlarm: false, remainM: 8000, remainSec: 1200 },
  },
  {
    label: '이번 역은 잠실역입니다. 내리실 문은 오른쪽입니다.',
    frame: { mode: 'TRANSIT', turn: 'SUBWAY_EXIT_ALARM', primary: '잠실역 右문', stationsLeft: 0, exitAlarm: true, remainM: 500, remainSec: 300 },
  },
  {
    label: '잠실역 2번 출구로 나가서 200m 직진하세요',
    frame: { mode: 'TRANSIT', turn: 'WALK_TO_DESTINATION', primary: '2번출구', distanceM: 200, remainM: 200, remainSec: 120 },
  },
];
