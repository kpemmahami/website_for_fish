import 'dart:convert';

import 'package:aquafarm_mobile/api_client.dart';
import 'package:aquafarm_mobile/app_controller.dart';
import 'package:aquafarm_mobile/institution_workspace.dart';
import 'package:aquafarm_mobile/offline_store.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets('temporary credentials require a password change without SMS', (
    tester,
  ) async {
    final controller = _InstitutionSignInController();
    const temporary = 'fictional-temporary-passphrase';
    const updated = 'cedar hills beneath the stars';
    final paths = <String>[];
    controller.api = ApiClient(
      baseUrl: 'https://example.com',
      client: MockClient((request) async {
        paths.add(request.url.path);
        final body = jsonDecode(request.body) as Map;
        if (request.url.path == '/auth/institution/login') {
          expect(body['password'] == temporary, isTrue);
          return http.Response('{"initial_password_token":"setup-token"}', 200);
        }
        expect(request.url.path, '/auth/institution/initial-password');
        expect(body['token'], 'setup-token');
        expect(body['current_password'] == temporary, isTrue);
        expect(body['password'] == updated, isTrue);
        expect(body['confirm_password'] == updated, isTrue);
        expect(body.containsKey('code'), isFalse);
        return http.Response('{"access_token":"full-session"}', 200);
      }),
    );
    await tester.pumpWidget(
      MaterialApp(home: InstitutionSignIn(controller: controller)),
    );
    await tester.enterText(
      find.byType(TextFormField).at(0),
      'bank@example.com',
    );
    await tester.enterText(find.byType(TextFormField).at(1), temporary);
    await tester.tap(find.widgetWithText(FilledButton, 'Sign in'));
    await tester.pumpAndSettle();
    expect(find.text('SMS verification code'), findsNothing);
    expect(find.text('Current temporary password'), findsOneWidget);
    expect(controller.token, isNull);
    await tester.enterText(find.byType(TextFormField).at(0), temporary);
    await tester.enterText(find.byType(TextFormField).at(1), updated);
    await tester.enterText(find.byType(TextFormField).at(2), updated);
    final submit = find.widgetWithText(FilledButton, 'Change password');
    await tester.ensureVisible(submit);
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(paths, [
      '/auth/institution/login',
      '/auth/institution/initial-password',
    ]);
    expect(controller.token, 'full-session');
    controller.dispose();
  });

  testWidgets('verified collectors can open their institution collections', (
    tester,
  ) async {
    final controller = AppController(OfflineStore());
    controller.api = ApiClient(
      baseUrl: 'https://example.com',
      client: MockClient((request) async {
        if (request.url.path == '/finance/institutions/mine') {
          return http.Response(
            jsonEncode([
              {
                'id': 4,
                'name': 'Verified bank',
                'role': 'collections',
                'status': 'verified',
              },
              {
                'id': 5,
                'name': 'Suspended bank',
                'role': 'collections',
                'status': 'suspended',
              },
            ]),
            200,
          );
        }
        expect(request.url.path, '/finance/institutions/4/collections');
        return http.Response(
          jsonEncode({
            'items': [
              {
                'customer_name': 'Test borrower',
                'account_number': 'AQUA-LOAN-000001',
                'amount_ghs': 25,
              },
            ],
            'total_ghs': 25,
            'count': 1,
            'has_more': false,
          }),
          200,
        );
      }),
    );
    await tester.pumpWidget(
      MaterialApp(home: InstitutionWorkspace(controller: controller)),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Suspended bank'));
    await tester.pumpAndSettle();
    expect(find.text('Test borrower'), findsNothing);
    await tester.tap(find.text('Verified bank'));
    await tester.pumpAndSettle();
    expect(find.text('Test borrower'), findsOneWidget);
    expect(find.text('AQUA-LOAN-000001'), findsOneWidget);
    expect(find.text('GHS 25.00'), findsOneWidget);
    controller.dispose();
  });
}

class _InstitutionSignInController extends AppController {
  _InstitutionSignInController() : super(OfflineStore());

  @override
  Future<void> acceptInstitutionSession(String accessToken) async {
    token = accessToken;
  }
}
