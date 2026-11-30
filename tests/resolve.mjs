// 앱 코드는 번들러(Metro) 방식이라 import에 확장자가 없어요 ('./config').
// Node로 테스트할 때 './config' → './config.js'로 찾게 해 주는 작은 도우미예요.
import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?js$/.test(spec)) {
    try { return await next(spec + '.js', ctx); } catch {}
  }
  return next(spec, ctx);
}`),
  import.meta.url
);
