// In development, React Native forwards console output from the phone to the
// Metro terminal on your computer, so these show up next to the bundler logs.
const TAG = '[joon]';

export const log = {
  info: (...args: unknown[]) => console.log(TAG, ...args),
  error: (...args: unknown[]) => console.error(TAG, ...args),
};
