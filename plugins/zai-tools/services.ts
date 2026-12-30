export const services = ["search", "reader", "zread"] as const;
export type Service = (typeof services)[number];
const paths = {
  search: "web_search_prime",
  reader: "web_reader",
  zread: "zread",
} as const;
export function endpoint(service: Service) {
  return `https://api.z.ai/api/mcp/${paths[service]}/mcp`;
}
export function validKey(key: string) {
  return /^[\x21-\x7e]{8,4096}$/.test(key) && !key.startsWith("https://");
}
// Serialize account writes; a failed operation must not poison subsequent ones.
export function serial() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>) => {
    const result = last.then(task);
    last = result.catch(() => undefined);
    return result;
  };
}
