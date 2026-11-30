import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';

// Keep the native splash (moon on #999999 / #1a1a1a) up until Joon has drawn the
// page you'll see, then cross-fade straight into it: no blank frame in between.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 320, fade: true });

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
