export {};

process.stderr.write("memhole: `memsearch` is now `memhole`; the old name stops working in 2.0.0.\n");
await import("./memhole.ts");
