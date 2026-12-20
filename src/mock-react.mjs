/**
 * 테스트용 React 대역. client.js의 순수 로직을 Node에서 불러오기 위한 것일 뿐,
 * 브라우저에서는 web shell의 정적 모듈 매핑이 실제 react를 제공합니다.
 */
export const useState = (init) => [typeof init === 'function' ? init() : init, () => {}];
export const useEffect = () => {};
export const useCallback = (fn) => fn;
export const createElement = (type, props, ...children) => ({ type, props, children });
export default { useState, useEffect, useCallback, createElement };
