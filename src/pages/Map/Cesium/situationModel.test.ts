import { describe, expect, it } from 'vitest';
import { buildFleet, positionAt, simulateEvents, ZONES } from './situationModel';

describe('situationModel', () => {
  it('builds a deterministic fleet of the expected size and mix', () => {
    const a = buildFleet();
    const b = buildFleet();
    expect(a).toEqual(b);
    expect(a).toHaveLength(61);
    expect(a.filter((t) => t.kind === 'aircraft').length).toBe(14);
    expect(a.filter((t) => t.affiliation === 'hostile').length).toBe(2);
    expect(new Set(a.map((t) => t.group)).size).toBe(6);
  });

  it('keeps positions inside the area of interest across the loop', () => {
    const fleet = buildFleet();
    for (let sec = 0; sec <= 12 * 3600; sec += 900) {
      fleet.forEach((target) => {
        const [lng, lat] = positionAt(target, sec);
        // 东海—黄海—对马海峡：航线两端是真实港口/机场（洋山、釜山、长崎、仁川、福冈……）
        expect(lng).toBeGreaterThan(119.5);
        expect(lng).toBeLessThan(130);
        expect(lat).toBeGreaterThan(29.5);
        expect(lat).toBeLessThan(37.6);
      });
    }
  });

  it('uses AIS identities consistent with the vessel flag, and dark targets carry no MMSI', () => {
    const MIDS: Record<string, string[]> = {
      CN: ['412', '413', '414'],
      PA: ['351', '352', '353', '354', '355', '356', '357', '370', '371', '372', '373'],
      LR: ['636'],
      MH: ['538'],
      HK: ['477'],
      KR: ['440', '441'],
      JP: ['431'],
    };
    const fleet = buildFleet();
    fleet
      .filter((t) => t.meta.mmsi)
      .forEach((t) => {
        expect(t.meta.mmsi).toMatch(/^\d{9}$/);
        expect(MIDS[t.meta.flag!]).toContain(t.meta.mmsi!.slice(0, 3));
      });
    fleet
      .filter((t) => t.affiliation === 'suspect' || t.affiliation === 'hostile')
      .forEach((t) => expect(t.meta.mmsi).toBeUndefined());
    // 商船船旗不止一种（真实航线上的方便旗）
    expect(new Set(fleet.filter((t) => t.group === 'merchant').map((t) => t.meta.flag)).size).toBeGreaterThan(2);
    // 拖网作业 3–5 节
    fleet.filter((t) => t.group === 'fisher').forEach((t) => expect(t.knots).toBeLessThanOrEqual(5));
    // 航班呼号 = 航司 ICAO 三字码 + 航班号
    fleet
      .filter((t) => t.group === 'transit' && t.affiliation !== 'hostile')
      .forEach((t) => expect(t.meta.flight).toMatch(/^[A-Z]{3}\d{3,4}$/));
  });

  it('simulates zone events in time order with alerts for hostiles entering warning zones', () => {
    const fleet = buildFleet();
    const events = simulateEvents(fleet);
    expect(events.length).toBeGreaterThan(0);
    const times = events.map((e) => e.atSec);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // 两条敌意航线直插核心区：至少产生进入警戒区/核心区的告警事件
    const hostileAlerts = events.filter((e) => e.alert && (e.targetId === 'V-X1' || e.targetId === 'A-X1'));
    expect(hostileAlerts.length).toBeGreaterThan(0);
    events.forEach((event) => {
      expect(ZONES.map((z) => z.id)).toContain(event.zone);
      expect(['enter', 'exit']).toContain(event.kind);
    });
  });

  it('pairs enter/exit per target and zone (strictly alternating, at most one unmatched)', () => {
    const events = simulateEvents(buildFleet());
    const byPair = new Map<string, typeof events>();
    events.forEach((event) => {
      const key = `${event.targetId}|${event.zone}`;
      byPair.set(key, [...(byPair.get(key) ?? []), event]);
    });
    expect(byPair.size).toBeGreaterThan(0);
    byPair.forEach((list) => {
      for (let i = 1; i < list.length; i++) {
        expect(list[i].kind).not.toBe(list[i - 1].kind);
        expect(list[i].atSec).toBeGreaterThan(list[i - 1].atSec);
      }
      const enters = list.filter((e) => e.kind === 'enter').length;
      expect(Math.abs(enters - (list.length - enters))).toBeLessThanOrEqual(1);
      // 只有 enter 会告警
      list.filter((e) => e.kind === 'exit').forEach((e) => expect(e.alert).toBe(false));
    });
    // 事件 id 唯一（页面用作 React key）
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it('simulates events deterministically', () => {
    expect(simulateEvents(buildFleet())).toEqual(simulateEvents(buildFleet()));
    // 不同种子的舰队给出不同的事件流（确定性来自种子，不是常量）
    expect(simulateEvents(buildFleet(1))).not.toEqual(simulateEvents(buildFleet()));
  });
});
