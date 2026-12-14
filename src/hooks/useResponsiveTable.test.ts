// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { readDensity, writeDensity } from './useResponsiveTable';

describe('表格密度记住上次的选择', () => {
  beforeEach(() => window.localStorage.clear());

  it('选过的密度按页面分别记住', () => {
    writeDensity('alarms', 'small');
    expect(readDensity('alarms')).toBe('small');
    expect(readDensity('devices')).toBeUndefined();
  });

  it('非法值不写入，被改坏的存储值读回为默认', () => {
    writeDensity('alarms', 'huge');
    expect(readDensity('alarms')).toBeUndefined();
    window.localStorage.setItem('umi-react-admin:density:alarms', 'oops');
    expect(readDensity('alarms')).toBeUndefined();
  });
});
