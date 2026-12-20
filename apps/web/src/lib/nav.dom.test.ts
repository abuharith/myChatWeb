// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  loadRailCollapsed,
  loadScreen,
  loadScrollTop,
  primaryOf,
  resolveScreen,
  saveRailCollapsed,
  saveScreen,
  saveScrollTop,
} from './nav';

describe('navigation memory', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('falls back to Chats for an unknown screen and for Admin without the role', () => {
    expect(resolveScreen(null, false)).toBe('chats');
    expect(resolveScreen('ghost', true)).toBe('chats');
    expect(resolveScreen('admin', false)).toBe('chats');
    expect(resolveScreen('admin', true)).toBe('admin');
    expect(resolveScreen('settings', false)).toBe('settings');
  });

  it('maps Media, Settings and Admin to the More tab', () => {
    expect(primaryOf('chats')).toBe('chats');
    expect(primaryOf('calls')).toBe('calls');
    expect(primaryOf('more')).toBe('more');
    expect(primaryOf('media')).toBe('more');
    expect(primaryOf('settings')).toBe('more');
    expect(primaryOf('admin')).toBe('more');
  });

  it('remembers the last screen and checks the admin role on load', () => {
    saveScreen('status');
    expect(loadScreen(false)).toBe('status');

    saveScreen('admin');
    expect(loadScreen(true)).toBe('admin');
    expect(loadScreen(false)).toBe('chats');
  });

  it('remembers whether the desktop rail is collapsed', () => {
    expect(loadRailCollapsed()).toBe(false);
    saveRailCollapsed(true);
    expect(loadRailCollapsed()).toBe(true);
    saveRailCollapsed(false);
    expect(loadRailCollapsed()).toBe(false);
  });

  it('keeps a separate scroll position per tab', () => {
    saveScrollTop('calls', 240);
    saveScrollTop('status', 80);
    expect(loadScrollTop('calls')).toBe(240);
    expect(loadScrollTop('status')).toBe(80);
    expect(loadScrollTop('contacts')).toBe(0);

    saveScrollTop('calls', 0);
    expect(loadScrollTop('calls')).toBe(0);
    expect(loadScrollTop('status')).toBe(80);
  });

  it('ignores values that cannot be a scroll offset', () => {
    saveScrollTop('calls', Number.NaN);
    saveScrollTop('calls', -12);
    expect(loadScrollTop('calls')).toBe(0);
    localStorage.setItem('voidlink:nav:scroll', 'not json');
    expect(loadScrollTop('calls')).toBe(0);
  });
});
