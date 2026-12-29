<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;

class LogoutOtherDevicesController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $request->validate([
            'password' => ['required', 'string'],
        ]);

        if (! Hash::check($request->password, $request->user()->password)) {
            return response()->json(['message' => 'The provided password is incorrect.'], 422);
        }

        Auth::guard('web')->logoutOtherDevices($request->password);

        return response()->json(['message' => 'All other sessions have been logged out.']);
    }
}
