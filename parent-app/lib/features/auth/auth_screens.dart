import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/app_icon.dart';
import '../../widgets/common.dart';
import '../settings/language_card.dart';
import 'google_widgets.dart';
import '../../l10n/l10n.dart';

class _Point extends StatelessWidget {
  const _Point(this.icon, this.title, this.body);
  final IconData icon;
  final String title, body;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            padding: const EdgeInsets.all(9),
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.09), borderRadius: BorderRadius.circular(12)),
            child: Icon(icon, size: 20, color: const Color(0xFF8DB0FF)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(color: Colors.white, fontSize: 15, fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text(body, style: const TextStyle(color: Colors.white60, fontSize: 13, height: 1.35)),
            ]),
          ),
        ]),
      );
}

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final fg = context.fg;
    return Scaffold(
      body: Container(
        width: double.infinity, height: double.infinity,
        decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [fg.navy900, fg.navy700])),
        child: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(28, 12, 28, 28),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(
                      padding: const EdgeInsets.all(9),
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(13),
                        gradient: const LinearGradient(colors: [Color(0xFF5B8CFF), Color(0xFF2F6BFF)]),
                      ),
                      child: const Icon(Icons.shield_rounded, color: Colors.white, size: 22),
                    ),
                    const SizedBox(width: 12),
                    Text(tr('FamilyGuard AI'), style: const TextStyle(color: Colors.white, fontSize: 17, fontWeight: FontWeight.w700, letterSpacing: 0.2)),
                    const Spacer(),
                    const LanguageMenuButton(color: Colors.white70),
                  ]),
                  const SizedBox(height: 40),
                  Text(tr('Healthy screen habits, together.'),
                      style: const TextStyle(color: Colors.white, fontSize: 34, fontWeight: FontWeight.w800, height: 1.12, letterSpacing: -0.5)),
                  const SizedBox(height: 14),
                  Text(tr('See how your child uses their phone and set limits that are clear, fair and visible to them.'),
                      style: const TextStyle(color: Colors.white70, fontSize: 16, height: 1.45)),
                  const SizedBox(height: 26),
                  Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.06),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(color: Colors.white.withValues(alpha: 0.10)),
                    ),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(tr('Apps your family uses').toUpperCase(),
                          style: const TextStyle(color: Colors.white54, fontSize: 11, fontWeight: FontWeight.w700, letterSpacing: 1.2)),
                      const SizedBox(height: 14),
                      Wrap(spacing: 12, runSpacing: 12, children: [for (final a in AppBadge.showcase) AppIcon(a)]),
                    ]),
                  ),
                  const SizedBox(height: 22),
                  _Point(Icons.bar_chart_rounded, tr('Clear usage reports'), tr('Daily and weekly screen time for every app.')),
                  _Point(Icons.timer_outlined, tr('Fair limits'), tr('Set time limits and bedtimes your child can see.')),
                  _Point(Icons.visibility_outlined, tr('Nothing hidden'), tr('Your child always knows what is monitored. Nothing is hidden.')),
                  const SizedBox(height: 24),
                  FilledButton(onPressed: () => context.go('/register'), child: Text(tr('Create account'))),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    style: OutlinedButton.styleFrom(foregroundColor: Colors.white, side: const BorderSide(color: Colors.white38)),
                    onPressed: () => context.go('/login'), child: Text(tr('I already have an account')),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Shared layout for login and register: gradient header with the logo, and the form on a floating card.
class _AuthShell extends StatelessWidget {
  const _AuthShell({required this.title, required this.subtitle, required this.children});
  final String title, subtitle;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final fg = context.fg;
    return Scaffold(
      body: Container(
        width: double.infinity, height: double.infinity,
        decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [fg.navy900, fg.navy700])),
        child: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 28),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    IconButton(
                      tooltip: tr('Back'), onPressed: () => context.go('/welcome'),
                      icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
                    ),
                    const Spacer(),
                    const LanguageMenuButton(color: Colors.white70),
                  ]),
                  const SizedBox(height: 8),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Container(
                        padding: const EdgeInsets.all(11),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(15),
                          gradient: const LinearGradient(colors: [Color(0xFF5B8CFF), Color(0xFF2F6BFF)]),
                          boxShadow: [BoxShadow(color: const Color(0xFF2F6BFF).withValues(alpha: 0.45), blurRadius: 18, offset: const Offset(0, 6))],
                        ),
                        child: const Icon(Icons.shield_rounded, color: Colors.white, size: 26),
                      ),
                      const SizedBox(height: 20),
                      Text(title, style: const TextStyle(color: Colors.white, fontSize: 30, fontWeight: FontWeight.w800, letterSpacing: -0.4)),
                      const SizedBox(height: 6),
                      Text(subtitle, style: const TextStyle(color: Colors.white70, fontSize: 15, height: 1.4)),
                    ]),
                  ),
                  const SizedBox(height: 24),
                  Container(
                    padding: const EdgeInsets.all(22),
                    decoration: BoxDecoration(
                      color: Theme.of(context).colorScheme.surface,
                      borderRadius: BorderRadius.circular(24),
                      boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: 0.30), blurRadius: 30, offset: const Offset(0, 14))],
                    ),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});
  @override
  ConsumerState<LoginScreen> createState() => _LoginState();
}

class _LoginState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _pass = TextEditingController();
  bool _busy = false;

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ref.read(authProvider.notifier).login(_email.text, _pass.text);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _AuthShell(
        title: tr('Welcome back'),
        subtitle: tr('Log in to see how your family is doing.'),
        children: [
          Form(
            key: _form,
            child: Column(children: [
              TextFormField(
                controller: _email, decoration: InputDecoration(labelText: tr('Email'), prefixIcon: const Icon(Icons.mail_outline_rounded)), keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                validator: (v) => (v == null || !v.contains('@')) ? tr('Enter your email') : null,
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _pass, decoration: InputDecoration(labelText: tr('Password'), prefixIcon: const Icon(Icons.lock_outline_rounded)), obscureText: true,
                autofillHints: const [AutofillHints.password], onFieldSubmitted: (_) => _submit(),
                validator: (v) => (v == null || v.isEmpty) ? tr('Enter your password') : null,
              ),
              const SizedBox(height: 22),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr('Log in'))),
              const GoogleButton(),
              const SizedBox(height: 6),
              TextButton(onPressed: () => context.go('/register'), child: Text(tr('Create an account'))),
            ]),
          ),
        ],
      );
}

class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({super.key});
  @override
  ConsumerState<RegisterScreen> createState() => _RegisterState();
}

class _RegisterState extends ConsumerState<RegisterScreen> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _pass = TextEditingController();
  bool _guardian = false;
  bool _busy = false;

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    if (!_guardian) {
      showInfo(context, tr('Please confirm you are the parent or legal guardian.'));
      return;
    }
    setState(() => _busy = true);
    try {
      await ref.read(authProvider.notifier).register(_email.text, _pass.text, _name.text);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _AuthShell(
        title: tr('Create your account'),
        subtitle: tr('Set up FamilyGuard in a minute.'),
        children: [
          Form(
            key: _form,
            child: Column(children: [
              TextFormField(controller: _name, decoration: InputDecoration(labelText: tr('Your name'), prefixIcon: const Icon(Icons.person_outline_rounded)), textCapitalization: TextCapitalization.words,
                  validator: (v) => (v == null || v.trim().isEmpty) ? tr('Enter your name') : null),
              const SizedBox(height: 14),
              TextFormField(controller: _email, decoration: InputDecoration(labelText: tr('Email'), prefixIcon: const Icon(Icons.mail_outline_rounded)), keyboardType: TextInputType.emailAddress,
                  validator: (v) => (v == null || !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v.trim())) ? tr('Enter a valid email') : null),
              const SizedBox(height: 14),
              TextFormField(controller: _pass, decoration: InputDecoration(labelText: tr('Password'), helperText: tr('At least 10 characters'), prefixIcon: const Icon(Icons.lock_outline_rounded)), obscureText: true,
                  validator: (v) => (v == null || v.length < 10) ? tr('Use at least 10 characters') : null),
              const SizedBox(height: 14),
              Container(
                decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(14)),
                child: CheckboxListTile(
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  controlAffinity: ListTileControlAffinity.leading, value: _guardian,
                  onChanged: (v) => setState(() => _guardian = v ?? false),
                  title: Text(tr('I am the parent or legal guardian of the children I will add, and I will tell them how their device is supervised.'), style: const TextStyle(fontSize: 13.5, height: 1.35)),
                ),
              ),
              const SizedBox(height: 18),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr('Create account'))),
              const GoogleButton(),
              const SizedBox(height: 6),
              TextButton(onPressed: () => context.go('/login'), child: Text(tr('I already have an account'))),
            ]),
          ),
        ],
      );
}
