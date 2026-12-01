import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:aquafarm_mobile/api_client.dart';
import 'package:aquafarm_mobile/app_controller.dart';
import 'package:aquafarm_mobile/collection_entry.dart';
import 'package:aquafarm_mobile/evidence_capture.dart';
import 'package:aquafarm_mobile/offline_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';

class MemoryCollections extends OfflineStore {
  final row = <String, Object?>{
    'collection_id': '9e97bd6f-86d1-4a35-90cb-e47f96ac5243',
    'loan_id': 4,
    'amount': '25.00',
    'video_path': 'test-collection-video.mp4',
    'captured_at': '2026-11-25T12:00:00Z',
    'device_recorded_at': '2026-11-25T12:00:15Z',
    'evidence_id': 30,
  };
  bool removed = false;

  @override
  Future<List<Map<String, Object?>>> pendingCollections(String scope) async =>
      !removed && scope == 'test-scope' ? [Map.of(row)] : [];

  @override
  Future<void> updateCollection(
    String scope,
    String id,
    Map<String, Object?> values,
  ) async {
    row.addAll(values);
  }

  @override
  Future<void> removeCollection(String scope, String id) async {
    removed = true;
  }
}

class PendingCollectionWrite extends OfflineStore {
  final write = Completer<void>();
  Map<String, Object?>? queued;

  @override
  Future<void> queueCollection(Map<String, Object?> row) async {
    await write.future;
    queued = row;
  }
}

void main() {
  testWidgets('a collection keeps its video if the form closes during save', (
    tester,
  ) async {
    final folder = Directory.systemTemp.createTempSync('aquafarm-collection-');
    addTearDown(() => folder.deleteSync(recursive: true));
    final video = File('${folder.path}/collection.mp4')
      ..writeAsStringSync('clip');
    final store = PendingCollectionWrite();
    final controller = AppController(store)
      ..api = ApiClient(baseUrl: 'https://example.com')
      ..user = {'id': 3};
    addTearDown(controller.dispose);
    final navigator = GlobalKey<NavigatorState>();

    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigator,
        home: CollectionEntry(
          controller: controller,
          scope: 'test-scope',
          loan: const {
            'loan_id': 4,
            'customer_name': 'Test borrower',
            'account_number': 'AQUA-LOAN-000004',
          },
        ),
      ),
    );
    await tester.enterText(find.byType(TextField), '25.00');
    await tester.tap(find.byType(CheckboxListTile));
    await tester.pump();
    await tester.tap(find.text('Record confirmation video'));
    await tester.pumpAndSettle();
    navigator.currentState!.pop(
      EvidenceCapture(
        videoPath: video.path,
        capturedAt: '2026-11-25T12:00:00Z',
        deviceRecordedAt: '2026-11-25T12:00:15Z',
        latitude: 0,
        longitude: 0,
        accuracy: 0,
      ),
    );
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Save to sync queue'));
    await tester.tap(find.text('Save to sync queue'));
    await tester.pumpWidget(const SizedBox.shrink());

    store.write.complete();
    await tester.pump();
    expect(store.queued?['video_path'], video.path);
    expect(await tester.runAsync(video.exists), isTrue);
  });

  test('manual sync retains a failed collection and retries with the same reference', () async {
    final store = MemoryCollections();
    final controller = AppController(store)..token = 'test-token';
    var requests = 0;
    controller.api = ApiClient(
      baseUrl: 'https://example.com',
      token: controller.token,
      client: MockClient((request) async {
        expect(request.url.path, '/finance/loans/4/field-repayments');
        expect(jsonDecode(request.body), {
          'collection_id': store.row['collection_id'],
          'amount_ghs': '25.00',
          'transaction_date': '2026-11-25',
          'customer_consented': true,
          'evidence_id': 30,
        });
        requests++;
        return requests == 1
            ? http.Response('{"detail":"Try again"}', 503)
            : http.Response('{"id":8}', 200);
      }),
    );
    expect(await syncCollections(controller, 'other-scope'), 0);
    expect(await syncCollections(controller, 'test-scope'), 0);
    expect(store.removed, isFalse);
    expect(store.row['last_error'], 'Try again');
    expect(await syncCollections(controller, 'test-scope'), 1);
    expect(store.removed, isTrue);
    expect(requests, 2);
    controller.dispose();
  });

  test(
    'standalone deposits sync through the separate deposit endpoint',
    () async {
      final store = MemoryCollections();
      store.row['kind'] = 'deposit';
      final controller = AppController(store)..token = 'test-token';
      controller.api = ApiClient(
        baseUrl: 'https://example.com',
        token: controller.token,
        client: MockClient((request) async {
          expect(request.url.path, '/finance/loans/4/field-deposits');
          return http.Response('{"id":8}', 200);
        }),
      );
      expect(await syncCollections(controller, 'test-scope'), 1);
      expect(store.removed, isTrue);
      controller.dispose();
    },
  );
}
