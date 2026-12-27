import AsyncStorage from '@react-native-async-storage/async-storage';

/** Browser-backed storage for credentials owned by this web-only build. */
export const privateStore = {
  getItemAsync(key: string): Promise<string | null> {
    return AsyncStorage.getItem(key);
  },
  setItemAsync(key: string, value: string): Promise<void> {
    return AsyncStorage.setItem(key, value);
  },
  deleteItemAsync(key: string): Promise<void> {
    return AsyncStorage.removeItem(key);
  },
};
