import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'app_controller.dart';
import 'collection_entry.dart';
import 'api_client.dart';

class InstitutionSignIn extends StatefulWidget {
  const InstitutionSignIn({required this.controller, super.key});

  final AppController controller;

  @override
  State<InstitutionSignIn> createState() => _InstitutionSignInState();
}

class _InstitutionSignInState extends State<InstitutionSignIn> {
  final _form = GlobalKey<FormState>();
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  final _newPassword = TextEditingController();
  final _confirmation = TextEditingController();
  String? _challenge;
  bool _busy = false;
  bool _showPasswords = false;
  String? _error;

  static const _commonPasswords = {
    'password1234',
    'password12345',
    'password123456',
    '123456789012',
    '1234567890123456',
    'qwerty123456',
    'admin12345678',
    'letmein123456',
    'iloveyou1234',
    'changeme1234',
    'correcthorsebatterystaple',
  };

  bool _isCommon(String value) {
    final normalized = value.trim().toLowerCase();
    return _commonPasswords.contains(normalized) ||
        normalized.runes.toSet().length < 3;
  }

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _newPassword.dispose();
    _confirmation.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on Object catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    await _run(() async {
      final api = widget.controller.api;
      final Map result;
      if (_challenge == null) {
        result = await api.send(
          'POST',
          '/auth/institution/login',
          body: {'email': _identifier.text.trim(), 'password': _password.text},
        ) as Map;
        if (!mounted) return;
        final challenge = result['initial_password_token'] as String?;
        if (challenge != null) {
          _password.clear();
          setState(() {
            _challenge = challenge;
            _showPasswords = false;
          });
          return;
        }
      } else {
        result = await api.send(
          'POST',
          '/auth/institution/initial-password',
          body: {
            'token': _challenge,
            'current_password': _password.text,
            'password': _newPassword.text,
            'confirm_password': _confirmation.text,
          },
        ) as Map;
      }
      if (!mounted) return;
      await widget.controller.acceptInstitutionSession(
        result['access_token'] as String,
      );
      if (mounted) {
        if (_challenge != null) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Your password has been changed successfully. Welcome to your financial institution dashboard.',
              ),
            ),
          );
        }
        Navigator.of(context).pop();
      }
    });
  }

  Future<void> _logout() async {
    setState(() => _busy = true);
    try {
      await widget.controller.api.send(
        'POST',
        '/auth/institution/initial-password/logout',
        body: {'token': _challenge},
      );
    } on Object {
      // Clear the local session if the server cannot be reached.
    } finally {
      if (mounted) Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final challenge = _challenge != null;
    return Scaffold(
      appBar: AppBar(
        title: Text(
          challenge ? 'Change password' : 'Financial institution sign-in',
        ),
      ),
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(
            padding: const EdgeInsets.all(24),
            children: [
              if (!challenge)
                TextFormField(
                  controller: _identifier,
                  decoration: const InputDecoration(
                    labelText: 'Email or phone number',
                  ),
                  validator: (value) => value == null || value.trim().isEmpty
                      ? 'Enter your email or phone number'
                      : null,
                ),
              if (challenge)
                const Text(
                  'Welcome to AquaFarm Manager Ghana. For security purposes, you are required to change your temporary password before accessing your financial institution dashboard.',
                ),
              TextFormField(
                controller: _password,
                obscureText: !_showPasswords,
                decoration: InputDecoration(
                  labelText: challenge
                      ? 'Current temporary password'
                      : 'Password',
                ),
                validator: (value) => value == null || value.isEmpty
                    ? 'Enter your password'
                    : null,
              ),
              if (challenge) ...[
                TextFormField(
                  controller: _newPassword,
                  obscureText: !_showPasswords,
                  decoration: const InputDecoration(labelText: 'New password'),
                  onChanged: (_) => setState(() {}),
                  validator: (value) {
                    if (value == null ||
                        value.runes.length < 12 ||
                        value.runes.length > 128) {
                      return 'Use 12 to 128 characters';
                    }
                    if (value == _password.text) {
                      return 'Choose a different password';
                    }
                    if (_isCommon(value)) {
                      return 'Choose a less common password';
                    }
                    return null;
                  },
                ),
                TextFormField(
                  controller: _confirmation,
                  obscureText: !_showPasswords,
                  decoration: const InputDecoration(
                    labelText: 'Confirm new password',
                  ),
                  validator: (value) => value != _newPassword.text
                      ? 'The new passwords do not match'
                      : null,
                ),
                const Text(
                  'Use 12 to 128 characters. A long, unique passphrase works well.',
                ),
                if (_newPassword.text.isNotEmpty)
                  Text(
                    _isCommon(_newPassword.text) ||
                            _newPassword.text.runes.length < 12
                        ? 'Password strength weak'
                        : _newPassword.text.runes.length < 16
                        ? 'Password strength fair'
                        : 'Password strength strong',
                  ),
                TextButton(
                  onPressed: _busy
                      ? null
                      : () => setState(() => _showPasswords = !_showPasswords),
                  child: Text(
                    _showPasswords ? 'Hide passwords' : 'Show passwords',
                  ),
                ),
              ],
              if (_error != null)
                Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _busy ? null : _submit,
                child: Text(
                  _busy
                      ? 'Please wait'
                      : challenge
                      ? 'Change password'
                      : 'Sign in',
                ),
              ),
              if (challenge)
                TextButton(
                  onPressed: _busy ? null : _logout,
                  child: const Text('Logout'),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class InstitutionWorkspace extends StatefulWidget {
  const InstitutionWorkspace({required this.controller, super.key});

  final AppController controller;

  @override
  State<InstitutionWorkspace> createState() => _InstitutionWorkspaceState();
}

class _InstitutionWorkspaceState extends State<InstitutionWorkspace> {
  late Future<List> _memberships;

  @override
  void initState() {
    super.initState();
    _memberships = _load();
  }

  Future<List> _load() async =>
      await widget.controller.api.get('/finance/institutions/mine') as List;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('My financial institutions'),
      actions: [
        IconButton(
          tooltip: 'Sign out',
          onPressed: widget.controller.signOut,
          icon: const Icon(Icons.logout),
        ),
      ],
    ),
    body: FutureBuilder<List>(
      future: _memberships,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(snapshot.error.toString()),
                TextButton(
                  onPressed: () => setState(() => _memberships = _load()),
                  child: const Text('Try again'),
                ),
              ],
            ),
          );
        }
        if (!snapshot.hasData) {
          return const Center(child: CircularProgressIndicator());
        }
        final memberships = snapshot.data!;
        if (memberships.isEmpty) {
          return const Center(child: Text('No institution memberships found.'));
        }
        return ListView(
          children: memberships
              .map(
                (entry) => ListTile(
                  title: Text(entry['name'] as String),
                  subtitle: Text('${entry['role']} · ${entry['status']}'),
                  onTap:
                      entry['status'] == 'verified' &&
                          const [
                            'owner',
                            'officer',
                            'collections',
                          ].contains(entry['role'])
                      ? () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => _InstitutionCollections(
                              controller: widget.controller,
                              institutionId: entry['id'] as int,
                            ),
                          ),
                        )
                      : null,
                ),
              )
              .toList(),
        );
      },
    ),
  );
}

class _InstitutionCollections extends StatefulWidget {
  const _InstitutionCollections({
    required this.controller,
    required this.institutionId,
  });

  final AppController controller;
  final int institutionId;

  @override
  State<_InstitutionCollections> createState() =>
      _InstitutionCollectionsState();
}

class _InstitutionCollectionsState extends State<_InstitutionCollections> {
  final _search = TextEditingController();
  late Future<Map> _result;
  String _view = 'today';
  bool get _customers => _view != 'today';
  bool get _deposits => _view == 'deposits';
  String _query = '';
  int _offset = 0;
  bool _syncing = false;
  String? _syncMessage;
  List<Map<String, Object?>> _queued = [];
  final _cachedCustomers = <String, Map>{};

  String get _scope =>
      '${widget.controller.apiBaseUrl}|${widget.controller.user?['id']}|${widget.institutionId}';

  Future<void> _loadQueue() async {
    if (widget.controller.user == null) return;
    final queued = await widget.controller.store.pendingCollections(_scope);
    if (mounted) setState(() => _queued = queued);
  }

  Future<void> _sync() async {
    if (_syncing) return;
    setState(() {
      _syncing = true;
      _syncMessage = null;
    });
    try {
      final count = await syncCollections(widget.controller, _scope);
      await _loadQueue();
      if (mounted) {
        setState(() {
          _syncMessage =
              '$count collections synced. ${_queued.length} still pending.';
          _result = _load();
        });
      }
    } on Object catch (error) {
      if (mounted) setState(() => _syncMessage = error.toString());
    } finally {
      if (mounted) setState(() => _syncing = false);
    }
  }

  Future<void> _playVideo(int evidenceId) async {
    final controller = widget.controller;
    try {
      await const MethodChannel(
        'aquafarm/collection-video',
      ).invokeMethod<void>('play', {
        'url':
            '${controller.apiBaseUrl}/finance/loan-evidence/$evidenceId/video',
        'token': controller.token,
      });
    } on PlatformException catch (error) {
      if (mounted) {
        setState(
          () => _syncMessage = error.message ?? 'Could not open the video.',
        );
      }
    }
  }

  Future<void> _collect(Map loan) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => CollectionEntry(
          controller: widget.controller,
          scope: _scope,
          loan: loan,
          deposit: _deposits,
        ),
      ),
    );
    if (saved == true && mounted) await _loadQueue();
  }

  @override
  void initState() {
    super.initState();
    _result = _load();
    _loadQueue();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<Map> _load() async {
    final resource = _customers ? 'collection-customers' : 'collections';
    final cacheKey = '$_view:$_offset:$_query';
    final customers = _customers;
    try {
      final result = await widget.controller.api.send(
        'GET',
        '/finance/institutions/${widget.institutionId}/$resource',
        query: {
          'offset': '$_offset',
          if (customers) 'search': _query,
          if (_deposits) 'deposits': 'true',
        },
      ) as Map;
      if (customers) _cachedCustomers[cacheKey] = result;
      return result;
    } on ApiException catch (error) {
      if (error.statusCode == null &&
          customers &&
          _cachedCustomers.containsKey(cacheKey)) {
        return {..._cachedCustomers[cacheKey]!, 'offline': true};
      }
      rethrow;
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('Collections'),
      actions: [
        TextButton(
          onPressed: _syncing || _queued.isEmpty ? null : _sync,
          child: Text(_syncing ? 'Syncing...' : 'Sync (${_queued.length})'),
        ),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          if (_syncMessage != null) Text(_syncMessage!),
          if (_queued.isNotEmpty)
            ExpansionTile(
              title: Text('${_queued.length} pending collections'),
              children: [
                for (final row in _queued)
                  ListTile(
                    title: Text(
                      "Loan #${row['loan_id']} - GHS ${row['amount']}",
                    ),
                    subtitle: Text(
                      (row['last_error'] as String?) ?? 'Waiting to sync',
                    ),
                  ),
              ],
            ),
          Padding(
            padding: const EdgeInsets.all(12),
            child: SegmentedButton<String>(
              segments: const [
                ButtonSegment(value: 'today', label: Text('Today')),
                ButtonSegment(value: 'loans', label: Text('Loans')),
                ButtonSegment(value: 'deposits', label: Text('Deposits')),
              ],
              selected: {_view},
              onSelectionChanged: (selection) => setState(() {
                _view = selection.single;
                _offset = 0;
                _result = _load();
              }),
            ),
          ),
          if (_customers)
            Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: _search,
                maxLength: 120,
                textInputAction: TextInputAction.search,
                decoration: const InputDecoration(
                  labelText: 'Customer or loan account number',
                ),
                onSubmitted: (value) => setState(() {
                  _query = value;
                  _offset = 0;
                  _result = _load();
                }),
              ),
            ),
          Expanded(
            child: FutureBuilder<Map>(
              future: _result,
              builder: (context, snapshot) {
                if (snapshot.connectionState != ConnectionState.done) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snapshot.hasError) {
                  return Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(snapshot.error.toString()),
                        TextButton(
                          onPressed: () => setState(() => _result = _load()),
                          child: const Text('Try again'),
                        ),
                      ],
                    ),
                  );
                }
                final data = snapshot.data!;
                final rows = data['items'] as List;
                final standalone = _customers
                    ? const []
                    : (data['standalone_items'] as List? ?? const []);
                return ListView(
                  children: [
                    if (data['offline'] == true)
                      const ListTile(
                        title: Text('Offline ? previously loaded results'),
                      ),
                    if (!_customers)
                      ListTile(
                        title: Text(
                          "${data['count']} posted repayments - GHS ${(data['total_ghs'] as num).toStringAsFixed(2)}",
                        ),
                      ),
                    for (final row in standalone)
                      ListTile(
                        title: Text(row['customer_name'] as String),
                        subtitle: const Text('Standalone deposit'),
                        trailing: Text(
                          'GHS ${(row['deposited_ghs'] as num).toStringAsFixed(2)}',
                        ),
                        leading: IconButton(
                          tooltip: 'Review deposit video',
                          onPressed: () =>
                              _playVideo(row['evidence_id'] as int),
                          icon: const Icon(Icons.play_circle_outline),
                        ),
                      ),
                    if (rows.isEmpty && standalone.isEmpty)
                      const ListTile(title: Text('No matching records.')),
                    for (final row in rows)
                      ListTile(
                        title: Text(row['customer_name'] as String),
                        subtitle: Text(
                          (row['deposited_ghs'] as num? ?? 0) > 0
                              ? "${row['account_number']} | Deposit GHS ${(row['deposited_ghs'] as num).toStringAsFixed(2)}"
                              : row['account_number'] as String,
                        ),
                        onTap: _customers ? () => _collect(row as Map) : null,
                        leading: !_customers && row['evidence_id'] is int
                            ? IconButton(
                                tooltip: 'Review video',
                                onPressed: () =>
                                    _playVideo(row['evidence_id'] as int),
                                icon: const Icon(Icons.play_circle_outline),
                              )
                            : null,
                        trailing: _customers
                            ? null
                            : Text(
                                'GHS ${(row['amount_ghs'] as num).toStringAsFixed(2)}',
                              ),
                      ),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        TextButton(
                          onPressed: _offset == 0
                              ? null
                              : () => setState(() {
                                  _offset -= 25;
                                  _result = _load();
                                }),
                          child: const Text('Previous'),
                        ),
                        TextButton(
                          onPressed: data['has_more'] != true
                              ? null
                              : () => setState(() {
                                  _offset += 25;
                                  _result = _load();
                                }),
                          child: const Text('Next'),
                        ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    ),
  );
}
