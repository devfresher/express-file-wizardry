import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const docker = (...args: string[]): string => execFileSync('docker', args, { encoding: 'utf8' }).trim();

/** Runs a server in Docker on a free local port. Resolves once `ready` answers. */
export const startContainer = async (image: string, port: number, env: Record<string, string>, ready: string) => {
  const variables = Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]);
  const id = docker('run', '-d', '--rm', '-p', `127.0.0.1::${port}`, ...variables, image);
  const stop = () => void docker('rm', '-f', id);
  try {
    const address = docker('port', id, String(port)).split('\n')[0];
    const url = `http://${address}`;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (
        await fetch(url + ready).then(
          (response) => response.ok,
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
