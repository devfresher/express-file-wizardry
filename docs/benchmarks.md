# Benchmarks

The repository includes a benchmark that compares express-file-wizardry with plain Multer for memory and disk uploads. It needs no extra packages.

```sh
npm run bench
```

Use `npm run bench -- --quick` for a short run that only checks that the benchmark works. The output names the hardware, the Node.js version and the method.

## Method

- Both libraries run in the same Express app with `NODE_ENV=production` and receive the same prebuilt multipart body. The files are PNG-like buffers.
- Both allow files of up to 10 MB and the same number of files. File Wizardry also checks the content with `accept: 'image'`. Multer has no `fileFilter`.
- The cases are one 64 KB file, one 8 MB file and ten 256 KB files in one request, each for memory and for disk storage.
- Each measurement starts a fresh server process and sends a warm-up of 20% of the requests. Four requests are in flight at a time over kept-alive connections.
- There are five rounds, and the order of the two libraries alternates.
- Throughput and memory are the median of the rounds. Latency is pooled over all rounds.
- Memory is the server's peak resident memory during the measured requests, including the memory Node.js itself uses. Garbage collection makes this figure vary between runs.
- Disk files are written to a temporary folder and deleted by the same code in the route handler for both libraries.

Results depend on the machine and on what else it is doing. The benchmark does not run in CI and is not part of the published package.
