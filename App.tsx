import React, { useEffect } from 'react';
import { LogBox } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import SongPage from './pages/Song.Page';
import HomePage from './pages/Home.Page';
import RecommendationsModal from './modals/Recommendations.Modal';
import LoadingModal from './modals/Loading.Modal';
import { RootStackParamList } from './types';
import { logApiDiagnostics } from './supports/helpers/ApiConnection.Helper';
import { authenticate } from './supports/helpers/Authentication.Helper';

const Stack = createNativeStackNavigator<RootStackParamList>();

const App = () => {
  useEffect(() => {
    const abortController = new AbortController();

    logApiDiagnostics();
    authenticate(abortController.signal);
    LogBox.ignoreAllLogs();

    return () => {
      abortController.abort();
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <NavigationContainer>
        <Stack.Navigator
          initialRouteName="HomePage"
          screenOptions={{ headerShown: false }}
        >
          <Stack.Screen name="HomePage" component={HomePage} />
          {/* iOS's built-in edge swipe doesn't start here, so SongPage uses the screens library's pan swipe, limited to the 50 pt next to the left edge so the swipe up to Recommendations still works. */}
          <Stack.Screen
            name="SongPage"
            component={SongPage}
            options={{
              fullScreenGestureEnabled: true,
              gestureResponseDistance: { end: 50 },
            }}
          />

          {/* Modals */}
          <Stack.Screen
            name="LoadingModal"
            component={LoadingModal}
            options={{ presentation: 'modal' }}
          />
          <Stack.Screen
            name="RecommendationsModal"
            component={RecommendationsModal}
            options={{ presentation: 'modal' }}
          />
        </Stack.Navigator>
      </NavigationContainer>
    </GestureHandlerRootView>
  );
};

export default App;
