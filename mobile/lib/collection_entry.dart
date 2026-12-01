import 'dart:io';
import 'dart:math';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';
import 'evidence_capture.dart';

String newCollectionId() {
  final random = Random.secure();
  final bytes = List.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  final hex = bytes
      .map((byte) => byte.toRadixString(16).padLeft(2, '0'))
      .join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

class CollectionEntry extends StatefulWidget {
  const CollectionEntry({
    required this.controller,
    required this.scope,
    required this.loan,
    this.deposit = false,
    super.key,
  });

  final AppController controller;
  final String scope;
  final Map loan;
  final bool deposit;

  @override
  State<CollectionEntry> createState() => _CollectionEntryState();
}

class _CollectionEntryState extends State<CollectionEntry> {
  final _amount = TextEditingController();
  bool _consent = false;
  bool _busy = false;
  String? _error;
  EvidenceCapture? _clip;

  @override
  void dispose() {
    _amount.dispose();
    final clip = _clip;
    // While saving, _save owns cleanup until the queue accepts the clip.
    if (clip != null && !_busy) File(clip.videoPath).delete().ignore();
    super.dispose();
  }

  bool get _validAmount {
    final amount = _amount.text.trim();
    return RegExp(r'^\d{1,12}(\.\d{1,2})?$').hasMatch(amount) &&
        double.parse(amount) > 0;
  }

  Future<void> _capture() async {
    if (!_consent || !_validAmount || _busy) return;
    final clip = await Navigator.of(context).push<EvidenceCapture>(
      MaterialPageRoute(
        builder: (_) => EvidenceCapturePage(
          api: widget.controller.api,
          store: widget.controller.store,
          ownerId: widget.controller.user!['id'] as int,
          farm: const {},
          unit: const {},
          activity: widget.deposit ? 'customer deposit' : 'loan repayment',
          collection: true,
        ),
      ),
    );
    if (clip == null) return;
    if (!mounted) {
      await File(clip.videoPath).delete();
      return;
    }
    setState(() => _clip = clip);
  }

  Future<void> _save() async {
    final clip = _clip;
    if (clip == null || !_consent || !_validAmount || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.controller.store.queueCollection({
        'collection_id': newCollectionId(),
        'scope': widget.scope,
        'loan_id': widget.loan['loan_id'],
        'kind': widget.deposit ? 'deposit' : 'repayment',
        'amount': _amount.text.trim(),
        'video_path': clip.videoPath,
        'captured_at': clip.capturedAt,
        'device_recorded_at': clip.deviceRecordedAt,
      });
    } on Object catch (error) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = error.toString();
        });
      } else {
        File(clip.videoPath).delete().ignore();
      }
      return;
    }
    _clip = null;
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: Scaffold(
      backgroundColor: const Color(0xffedf6f4),
      appBar: AppBar(
        backgroundColor: const Color(0xff113042),
        foregroundColor: Colors.white,
        title: Text(
          widget.deposit ? 'Record deposit' : 'Collect loan repayment',
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Card(
            color: Colors.white,
            child: ListTile(
              leading: const Icon(
                Icons.account_balance_outlined,
                color: Color(0xff007d74),
              ),
              title: Text(widget.loan['customer_name'] as String),
              subtitle: widget.deposit
                  ? null
                  : Text(widget.loan['account_number'] as String),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _amount,
            enabled: _clip == null && !_busy,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(
              labelText: 'Amount received (GHS)',
            ),
            onChanged: (_) => setState(() {}),
          ),
          if (!widget.deposit)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 12),
              child: Text(
                'Any amount above the outstanding loan balance is recorded as a separate deposit with this institution.',
              ),
            ),
          CheckboxListTile(
            value: _consent,
            onChanged: _clip != null || _busy
                ? null
                : (value) => setState(() => _consent = value == true),
            title: const Text(
              'The customer consents to video confirmation of the amount received.',
            ),
          ),
          if (_clip == null)
            OutlinedButton(
              onPressed: _consent && _validAmount && !_busy ? _capture : null,
              child: const Text('Record confirmation video'),
            )
          else
            const Text('Confirmation video captured'),
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 12),
            child: Text(
              'Sync as soon as you reconnect. The video must upload within '
              '24 hours of recording.',
            ),
          ),
          if (_error != null) Text(_error!),
          FilledButton(
            onPressed: _clip == null || _busy ? null : _save,
            child: const Text('Save to sync queue'),
          ),
        ],
      ),
    ),
  );
}

Future<int> syncCollections(AppController controller, String scope) async {
  final api = controller.api;
  final token = controller.token;
  var synced = 0;
  for (final row in await controller.store.pendingCollections(scope)) {
    if (token == null || controller.token != token || controller.api != api) {
      break;
    }
    final id = row['collection_id'] as String;
    final loanId = row['loan_id'] as int;
    final path = row['video_path'] as String;
    final capturedAt = row['captured_at'] as String;
    final deposit = row['kind'] == 'deposit';
    try {
      final evidence =
          (row['evidence_id'] as int?) ??
          await api.uploadCollectionVideo(
            loanId,
            path,
            capturedAt,
            row['device_recorded_at'] as String,
            kind: deposit ? 'deposit' : 'repayment',
          );
      await controller.store.updateCollection(scope, id, {
        'evidence_id': evidence,
      });
      if (controller.token != token || controller.api != api) break;
      await api.send(
        'POST',
        '/finance/loans/$loanId/${deposit ? 'field-deposits' : 'field-repayments'}',
        body: {
          'collection_id': id,
          'amount_ghs': row['amount'],
          'transaction_date': capturedAt.substring(0, 10),
          'customer_consented': true,
          'evidence_id': evidence,
        },
      );
      await controller.store.removeCollection(scope, id);
      await File(path).delete().catchError((Object _) => File(path));
      synced++;
    } on Object catch (error) {
      await controller.store.updateCollection(scope, id, {
        'last_error': error.toString(),
      });
    }
  }
  return synced;
}

class CollectionDepositsPage extends StatefulWidget {
  const CollectionDepositsPage({required this.controller, super.key});
  final AppController controller;

  @override
  State<CollectionDepositsPage> createState() => _CollectionDepositsPageState();
}

class _CollectionDepositsPageState extends State<CollectionDepositsPage> {
  late final Future<dynamic> _deposits = widget.controller.api.get(
    '/finance/my-collection-deposits',
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Recorded deposits')),
    body: FutureBuilder<dynamic>(
      future: _deposits,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return Center(child: Text(snapshot.error.toString()));
        }
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        final deposits = snapshot.data as List;
        if (deposits.isEmpty) {
          return const Center(child: Text('No deposits recorded yet.'));
        }
        return ListView(
          children: [
            for (final row in deposits)
              ListTile(
                title: Text(row['institution'] as String),
                trailing: Text(
                  'GHS ${(row['recorded_deposits_ghs'] as num).toStringAsFixed(2)}',
                ),
              ),
          ],
        );
      },
    ),
  );
}
