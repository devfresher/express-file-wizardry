import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim();

interface ContainerOptions {
  port: number;
  env: Record<string, string>;
  command?: string[];
  /** A path, and the status it answers with once the server is up. */
  ready: { path: string; status: number };
}

/** Runs a server in Docker on a free local port. Resolves once it is ready. */
export const startContainer = async (image: string, { port, env, command = [], ready }: ContainerOptions) => {
  const variables = Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]);
  const id = docker('run', '-d', '--rm', '-p', `127.0.0.1::${port}`, ...variables, image, ...command);
  const stop = () => void docker('rm', '-f', id);
  try {
    const address = docker('port', id, String(port)).split('\n')[0];
    const url = `http://${address}`;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (
        await fetch(url + ready.path).then(
          (response) => response.status === ready.status,
          () => false,
        )
      )
        return { url, stop };
      await wait(500);
    }
    throw new Error(`The server did not start:\n${docker('logs', id)}`);
  } catch (error) {
    stop();
    throw error;
  }
};
