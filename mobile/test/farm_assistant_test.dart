import 'dart:convert';

import 'package:aquafarm_mobile/api_client.dart';
import 'package:aquafarm_mobile/app_controller.dart';
import 'package:aquafarm_mobile/farm_assistant_page.dart';
import 'package:aquafarm_mobile/offline_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets(
    'farm assistant uses the selected farm and carries chat history',
    (tester) async {
      final requests = <Map<String, dynamic>>[];
      final controller = AppController(OfflineStore())
        ..selectedFarmId = 7
        ..api = ApiClient(
          baseUrl: 'https://farm.example',
          client: MockClient((request) async {
            expect(request.url.path, '/farms/7/assistant');
            if (request.method == 'GET') {
              return http.Response(
                jsonEncode({
                  'ai_enabled': true,
                  'cycles': [
                    {'id': 12, 'species': 'Tilapia', 'unit_name': 'Pond A'},
                  ],
                }),
                200,
              );
            }
            requests.add(jsonDecode(request.body) as Map<String, dynamic>);
            return http.Response(
              jsonEncode({
                'answer': 'Answer ${requests.length}',
                'source': 'AI · farm dashboard and general guidance',
              }),
              200,
            );
          }),
        );

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(body: FarmAssistantPage(controller: controller)),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('send your question'), findsOneWidget);

      final question = find.byKey(const ValueKey('farm-assistant-question'));
      await tester.enterText(question, 'How can I improve growth?');
      await tester.pump();
      await tester.tap(find.text('Send question'));
      await tester.pumpAndSettle();
      expect(find.text('Answer 1'), findsOneWidget);
      expect(requests.single['cycle_id'], 12);
      expect(requests.single['margin_pct'], 25);
      expect(requests.single['history'], isEmpty);

      await tester.enterText(question, 'Can you explain that?');
      await tester.pump();
      await tester.tap(find.text('Send question'));
      await tester.pumpAndSettle();
      expect(requests[1]['history'], [
        {'role': 'user', 'content': 'How can I improve growth?'},
        {'role': 'assistant', 'content': 'Answer 1'},
      ]);

      controller.dispose();
    },
  );
}
