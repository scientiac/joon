import { registerRootComponent } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as SplashScreen from 'expo-splash-screen';

// Keep the native splash (moon on #999999 / #1a1a1a) up until Joon has drawn the
// page you'll see, then cross-fade straight into it: no blank frame in between.
SplashScreen.preventAutoHideAsync().catch(() => {});
// Expo Go can't customise the splash (and warns): only set the fade in real builds.
if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient) {
  SplashScreen.setOptions({ duration: 320, fade: true });
}

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
