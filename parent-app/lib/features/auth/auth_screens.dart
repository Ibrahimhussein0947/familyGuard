import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../settings/language_card.dart';
import 'google_widgets.dart';
import '../../l10n/l10n.dart';

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final fg = context.fg;
    return Scaffold(
      body: Container(
        decoration: BoxDecoration(gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [fg.navy900, fg.navy700])),
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Align(alignment: Alignment.centerRight, child: LanguageMenuButton(color: Colors.white70)),
              const Spacer(),
              Text(tr('FamilyGuard AI'), style: TextStyle(color: Colors.white70, fontSize: 14)),
              const SizedBox(height: 8),
              Text(tr('Healthy screen habits, together.'), style: TextStyle(color: Colors.white, fontSize: 32, fontWeight: FontWeight.w700, height: 1.15)),
              const SizedBox(height: 12),
              Text(tr('See how your child uses their phone and set limits that are clear, fair and visible to them.'), style: TextStyle(color: Colors.white70, fontSize: 16)),
              const SizedBox(height: 12),
              Text(tr('Your child always knows what is monitored. Nothing is hidden.'), style: TextStyle(color: Colors.white60, fontSize: 13)),
              const SizedBox(height: 28),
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
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(tr('Welcome back')), leading: BackButton(onPressed: () => context.go('/welcome'))),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Form(
            key: _form,
            child: Column(children: [
              TextFormField(
                controller: _email, decoration: InputDecoration(labelText: tr('Email')), keyboardType: TextInputType.emailAddress,
                autofillHints: const [AutofillHints.email],
                validator: (v) => (v == null || !v.contains('@')) ? tr('Enter your email') : null,
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _pass, decoration: InputDecoration(labelText: tr('Password')), obscureText: true,
                autofillHints: const [AutofillHints.password], onFieldSubmitted: (_) => _submit(),
                validator: (v) => (v == null || v.isEmpty) ? tr('Enter your password') : null,
              ),
              const SizedBox(height: 22),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr('Log in'))),
              TextButton(onPressed: () => context.go('/register'), child: Text(tr('Create an account'))),
              const GoogleButton(),
            ]),
          ),
        ]),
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
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(tr('Create your account')), leading: BackButton(onPressed: () => context.go('/welcome'))),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          Form(
            key: _form,
            child: Column(children: [
              TextFormField(controller: _name, decoration: InputDecoration(labelText: tr('Your name')), textCapitalization: TextCapitalization.words,
                  validator: (v) => (v == null || v.trim().isEmpty) ? tr('Enter your name') : null),
              const SizedBox(height: 14),
              TextFormField(controller: _email, decoration: InputDecoration(labelText: tr('Email')), keyboardType: TextInputType.emailAddress,
                  validator: (v) => (v == null || !RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(v.trim())) ? tr('Enter a valid email') : null),
              const SizedBox(height: 14),
              TextFormField(controller: _pass, decoration: InputDecoration(labelText: tr('Password'), helperText: tr('At least 10 characters')), obscureText: true,
                  validator: (v) => (v == null || v.length < 10) ? tr('Use at least 10 characters') : null),
              const SizedBox(height: 14),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, value: _guardian,
                onChanged: (v) => setState(() => _guardian = v ?? false),
                title: Text(tr('I am the parent or legal guardian of the children I will add, and I will tell them how their device is supervised.')),
              ),
              const SizedBox(height: 14),
              FilledButton(onPressed: _busy ? null : _submit, child: _busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr('Create account'))),
              const GoogleButton(),
            ]),
          ),
        ]),
      );
}
