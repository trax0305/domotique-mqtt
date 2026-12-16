import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Modal, View, useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { AuthProvider, useAuth } from '@/auth/auth-context';
import { CognitoLogin } from '@/components/cognito-login';
import { MqttProvider } from '@/mqtt/mqtt-context';
import { AutomationProvider } from '@/automation/automation-context';

SplashScreen.preventAutoHideAsync();

function AuthenticatedLayout() {
  const colorScheme = useColorScheme();
  const { session } = useAuth();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <View style={{ flex: 1 }}>
        <MqttProvider>
          <AutomationProvider>
            <AppTabs />
          </AutomationProvider>
        </MqttProvider>
        <Modal visible={!session} animationType="none" presentationStyle="fullScreen" onRequestClose={() => {}}>
          <CognitoLogin />
        </Modal>
        <AnimatedSplashOverlay />
      </View>
    </ThemeProvider>
  );
}

export default function TabLayout() {
  return (
    <AuthProvider>
      <AuthenticatedLayout />
    </AuthProvider>
  );
}
