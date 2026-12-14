// 心桥 MindBridge：本机可用运行时为 Node 20.19.5。
// 已实测 `vite build`(8.0.16) 与 `tsc --noEmit`(5.x) 在该版本下正常工作，
// 因此把模板原带的 22.13+ 门槛放宽到 20.19+，只拦明显过老的运行时。
export function checkNode(version = process.versions.node) {
  const [major, minor] = version.split('.').map(Number);
  if (major < 20 || (major === 20 && minor < 19)) {
    throw new Error(`心桥需要 Node 20.19 及以上来跑 Vite 8 与 tsc；当前是 ${version}。请切换运行时后重试。`);
  }
}
checkNode();
