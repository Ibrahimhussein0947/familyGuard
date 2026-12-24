import 'features/cameras/camera_events_screen.dart';
import 'features/cameras/cameras_screen.dart';
import 'features/find/find_screen.dart';
import 'features/remote_camera/remote_camera_screen.dart';
import 'features/calls/calls_screen.dart';
import 'features/safety/safety_screen.dart';
import 'features/websites/websites_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/theme.dart';
import 'l10n/l10n.dart';
import 'features/alerts/alerts_screen.dart';
import 'features/apps/apps_screen.dart';
import 'features/auth/auth_screens.dart';
import 'features/devices/devices_screen.dart';
import 'features/home/chat_screen.dart';
import 'features/home/extras_screen.dart';
import 'features/home/learning_screen.dart';
import 'features/home/home_screen.dart';
import 'features/location/location_screen.dart';
import 'features/reports/reports_screen.dart';
import 'features/schedules/schedules_screen.dart';
import 'features/settings/help_screen.dart';
import 'features/settings/plan_screen.dart';
import 'features/settings/settings_screen.dart';
import 'state/providers.dart';
import 'widgets/common.dart';
import 'widgets/push_listener.dart';

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref.listen(authProvider.select((s) => s.status), (_, __) => refresh.value++);
  ref.onDispose(refresh.dispose);

  return GoRouter(
    initialLocation: '/home',
    refreshListenable: refresh,
    redirect: (context, state) {
      final status = ref.read(authProvider).status;
      final loc = state.matchedLocation;
      final isAuthPage = const ['/welcome', '/login', '/register'].contains(loc);
      switch (status) {
        case AuthStatus.unknown:
        case AuthStatus.error:
          return loc == '/boot' ? null : '/boot';
        case AuthStatus.loggedOut:
          return isAuthPage ? null : '/welcome';
        case AuthStatus.loggedIn:
          return (isAuthPage || loc == '/boot') ? '/home' : null;
      }
    },
    routes: [
      GoRoute(path: '/boot', builder: (_, __) => const _BootScreen()),
      GoRoute(path: '/welcome', builder: (_, __) => const WelcomeScreen()),
      GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
      GoRoute(path: '/register', builder: (_, __) => const RegisterScreen()),
      GoRoute(path: '/extras', builder: (_, __) => const ExtrasScreen()),
      GoRoute(path: '/learning', builder: (_, __) => const LearningScreen()),
      GoRoute(path: '/chat', builder: (_, __) => const ChatScreen()),
      GoRoute(path: '/devices', builder: (_, __) => const DevicesScreen()),
      GoRoute(path: '/location', builder: (_, __) => const LocationScreen()),
      GoRoute(path: '/safety', builder: (_, __) => const SafetyScreen()),
      GoRoute(path: '/calls', builder: (_, __) => const CallsScreen()),
      GoRoute(path: '/websites', builder: (_, __) => const WebsitesScreen()),
      GoRoute(path: '/cameras', builder: (_, __) => const CamerasScreen()),
      GoRoute(path: '/cameras/:cameraId', builder: (_, s) => CameraEventsScreen(cameraId: s.pathParameters['cameraId']!)),
      GoRoute(path: '/find/:deviceId', builder: (_, s) => FindScreen(deviceId: s.pathParameters['deviceId']!)),
      GoRoute(path: '/remote-camera/:deviceId', builder: (_, s) => RemoteCameraScreen(deviceId: s.pathParameters['deviceId']!)),
      GoRoute(path: '/requests', builder: (_, __) => const RequestsScreen()),
      GoRoute(path: '/plan', builder: (_, __) => const PlanScreen()),
      GoRoute(path: '/help', builder: (_, __) => const HelpScreen()),
      GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen()),
      ShellRoute(
        builder: (context, state, child) => _Shell(location: state.matchedLocation, child: child),
        routes: [
          GoRoute(path: '/home', builder: (_, __) => const HomeScreen()),
          GoRoute(path: '/apps', builder: (_, __) => const AppsScreen()),
          GoRoute(path: '/schedules', builder: (_, __) => const SchedulesScreen()),
          GoRoute(path: '/reports', builder: (_, __) => const ReportsScreen()),
          GoRoute(path: '/alerts', builder: (_, __) => const AlertsScreen()),
        ],
      ),
    ],
  );
});

final _messengerKey = Provider((_) => GlobalKey<ScaffoldMessengerState>());

class FamilyGuardApp extends ConsumerWidget {
  const FamilyGuardApp({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lang = ref.watch(langProvider);
    final router = ref.watch(routerProvider);
    final messenger = ref.watch(_messengerKey);
    return MaterialApp.router(
      scaffoldMessengerKey: messenger,
      title: 'FamilyGuard',
      debugShowCheckedModeBanner: false,
      theme: buildTheme(Brightness.light),
      darkTheme: buildTheme(Brightness.dark),
      routerConfig: router,
      // Flutter's own widgets (date and time pickers, "OK") speak Amharic but not Afaan Oromoo, which uses English for them.
      locale: Locale(lang == AppLang.am ? 'am' : 'en'),
      supportedLocales: const [Locale('en'), Locale('am')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      // Everything below is rebuilt when the language changes, so every tr() is looked up again.
      builder: (context, child) => PushListener(
        messenger: messenger,
        onOpen: router.push,
        child: KeyedSubtree(key: ValueKey(lang), child: child ?? const SizedBox.shrink()),
      ),
    );
  }
}

class _BootScreen extends ConsumerWidget {
  const _BootScreen();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(authProvider);
    return Scaffold(
      body: s.status == AuthStatus.error
          ? EmptyState(icon: Icons.cloud_off, title: tr('Cannot reach FamilyGuard'), message: s.error ?? tr('Check your connection.'), action: FilledButton(onPressed: () => ref.read(authProvider.notifier).restore(), child: Text(tr('Try again'))))
          : const Center(child: CircularProgressIndicator()),
    );
  }
}

class _Shell extends ConsumerWidget {
  const _Shell({required this.location, required this.child});
  final String location;
  final Widget child;

  static const _tabs = ['/home', '/apps', '/schedules', '/reports', '/alerts'];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadCountProvider);
    final idx = _tabs.indexWhere(location.startsWith).clamp(0, _tabs.length - 1);
    return Scaffold(
      body: child,
      bottomNavigationBar: NavigationBar(
        selectedIndex: idx,
        onDestinationSelected: (i) => context.go(_tabs[i]),
        destinations: [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: tr('Home')),
          NavigationDestination(icon: Icon(Icons.apps_outlined), selectedIcon: Icon(Icons.apps), label: tr('Apps')),
          NavigationDestination(icon: Icon(Icons.schedule_outlined), selectedIcon: Icon(Icons.schedule), label: tr('Limits')),
          NavigationDestination(icon: Icon(Icons.bar_chart_outlined), selectedIcon: Icon(Icons.bar_chart), label: tr('Reports')),
          NavigationDestination(
            icon: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.notifications_outlined)),
            selectedIcon: Badge(isLabelVisible: unread > 0, label: Text('$unread'), child: const Icon(Icons.notifications)),
            label: tr('Alerts'),
          ),
        ],
      ),
    );
  }
}
