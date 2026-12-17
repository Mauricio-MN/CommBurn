import { extname } from "node:path";

// Only paths the operating system passes to the app are read, so the renderer never chooses files.
export function projectFilePathsFromArgs(args) {
  return args.filter((arg) => typeof arg === "string" && !arg.startsWith("-") && extname(arg).toLowerCase() === ".cbj");
}
