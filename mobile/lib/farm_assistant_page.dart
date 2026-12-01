import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'app_controller.dart';

class FarmAssistantPage extends StatefulWidget {
  const FarmAssistantPage({required this.controller, super.key});

  final AppController controller;

  @override
  State<FarmAssistantPage> createState() => _FarmAssistantPageState();
}

class _FarmAssistantPageState extends State<FarmAssistantPage> {
  final _question = TextEditingController();
  final _margin = TextEditingController(text: '25');
  int? _farmId;
  int? _cycleId;
  Map<String, dynamic>? _config;
  final List<_AssistantExchange> _exchanges = [];
  String? _error;
  bool _loading = false;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _farmId = widget.controller.selectedFarmId;
    if (_farmId != null) {
      _loading = true;
      unawaited(_load(_farmId!));
    }
  }

  @override
  void didUpdateWidget(covariant FarmAssistantPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final selectedFarmId = widget.controller.selectedFarmId;
    if (selectedFarmId == _farmId) return;
    _farmId = selectedFarmId;
    _config = null;
    _cycleId = null;
    _exchanges.clear();
    _error = null;
    _loading = selectedFarmId != null;
    _question.clear();
    if (selectedFarmId != null) unawaited(_load(selectedFarmId));
  }

  @override
  void dispose() {
    _question.dispose();
    _margin.dispose();
    super.dispose();
  }

  Future<void> _load(int farmId) async {
    try {
      final config = await widget.controller.loadFarmAssistant(farmId);
      if (!mounted || _farmId != farmId) return;
      final cycles = config['cycles'] as List? ?? const [];
      setState(() {
        _config = config;
        _cycleId = cycles.length == 1
            ? (cycles.single as Map)['id'] as int
            : null;
        _loading = false;
        _error = null;
      });
    } on Object catch (error) {
      if (!mounted || _farmId != farmId) return;
      setState(() {
        _loading = false;
        _error = error.toString();
      });
    }
  }

  Future<void> _send() async {
    final farmId = _farmId;
    final text = _question.text.trim();
    final marginPct = double.tryParse(_margin.text);
    if (farmId == null || text.isEmpty || _sending) return;
    if (marginPct == null ||
        !marginPct.isFinite ||
        marginPct < 0 ||
        marginPct > 99.99) {
      setState(() => _error = 'Enter a profit margin from 0 to 99.99.');
      return;
    }

    final history = <Map<String, String>>[];
    final recentExchanges = _exchanges.length > 3
        ? _exchanges.sublist(_exchanges.length - 3)
        : _exchanges;
    for (final exchange in recentExchanges) {
      history.add({'role': 'user', 'content': exchange.question});
      if (exchange.source != 'Pricing advisor') {
        history.add({'role': 'assistant', 'content': exchange.answer});
      }
    }

    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final reply = await widget.controller.askFarmAssistant(
        farmId,
        question: text,
        cycleId: _cycleId,
        marginPct: marginPct,
        history: history,
      );
      if (!mounted || _farmId != farmId) return;
      setState(() {
        _exchanges.add(
          _AssistantExchange(
            question: text,
            answer: reply['answer'] as String,
            source: reply['source'] as String,
          ),
        );
        _question.clear();
      });
    } on Object catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_farmId == null) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text('Register or select a farm to use the assistant.'),
        ),
      );
    }
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_config == null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error ?? 'The assistant could not be loaded.'),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: () {
                setState(() {
                  _loading = true;
                  _error = null;
                });
                unawaited(_load(_farmId!));
              },
              child: const Text('Try again'),
            ),
          ],
        ),
      );
    }

    final cycles = (_config!['cycles'] as List? ?? const [])
        .map((item) => Map<String, dynamic>.from(item as Map))
        .toList();
    final aiEnabled = _config!['ai_enabled'] == true;
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Farm assistant', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 4),
          Text(
            aiEnabled
                ? 'AI answers send your question and farm summary figures to OpenAI. Avoid personal or payment details.'
                : 'Built-in farm reports, pricing estimates, and fish-care guidance are available. Open-ended AI answers require provider setup.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              key: const ValueKey('farm-assistant-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ],
          const SizedBox(height: 8),
          Expanded(
            child: _exchanges.isEmpty
                ? const Center(
                    child: Text(
                      'Ask about your farm records, pricing, cash activity, or fish care.',
                    ),
                  )
                : ListView.builder(
                    itemCount: _exchanges.length,
                    itemBuilder: (context, index) {
                      final exchange = _exchanges[index];
                      return Card(
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'You',
                                style: Theme.of(context).textTheme.labelLarge,
                              ),
                              Text(exchange.question),
                              const SizedBox(height: 8),
                              Text(
                                'Farm assistant',
                                style: Theme.of(context).textTheme.labelLarge,
                              ),
                              Text(exchange.answer),
                              const SizedBox(height: 4),
                              Text(
                                exchange.source,
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
          if (_sending) const LinearProgressIndicator(),
          Wrap(
            spacing: 6,
            runSpacing: 0,
            children:
                [
                      'Summarize my farm records',
                      'What price should I sell my fish for?',
                      'Cash flow for the last 30 days',
                      'What should I record when feeding fish?',
                    ]
                    .map(
                      (prompt) => ChoiceChip(
                        label: Text(prompt),
                        selected: false,
                        onSelected: _sending
                            ? null
                            : (_) => setState(() => _question.text = prompt),
                      ),
                    )
                    .toList(),
          ),
          const SizedBox(height: 8),
          DropdownButtonFormField<int?>(
            key: ValueKey('assistant-cycle-$_farmId'),
            initialValue: _cycleId,
            decoration: const InputDecoration(labelText: 'Cycle for pricing'),
            items: [
              const DropdownMenuItem<int?>(
                value: null,
                child: Text('No cycle selected'),
              ),
              ...cycles.map(
                (cycle) => DropdownMenuItem<int?>(
                  value: cycle['id'] as int,
                  child: Text('${cycle['unit_name']} · ${cycle['species']}'),
                ),
              ),
            ],
            onChanged: _sending
                ? null
                : (value) => setState(() => _cycleId = value),
          ),
          const SizedBox(height: 8),
          TextField(
            controller: _margin,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            enabled: !_sending,
            decoration: const InputDecoration(
              labelText: 'Target profit margin (%)',
            ),
          ),
          const SizedBox(height: 8),
          TextField(
            key: const ValueKey('farm-assistant-question'),
            controller: _question,
            minLines: 1,
            maxLines: 3,
            maxLength: 1500,
            enabled: !_sending,
            textInputAction: TextInputAction.send,
            onSubmitted: (_) => unawaited(_send()),
            onChanged: (_) => setState(() {}),
            decoration: const InputDecoration(
              labelText: 'Your question',
              hintText: 'Ask about your farm',
            ),
          ),
          FilledButton.icon(
            onPressed: _sending || _question.text.trim().isEmpty
                ? null
                : () => unawaited(_send()),
            icon: const Icon(Icons.send),
            label: Text(_sending ? 'Getting answer…' : 'Send question'),
          ),
        ],
      ),
    );
  }
}

class _AssistantExchange {
  const _AssistantExchange({
    required this.question,
    required this.answer,
    required this.source,
  });

  final String question;
  final String answer;
  final String source;
}
