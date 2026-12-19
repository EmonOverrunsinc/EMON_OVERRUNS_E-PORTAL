package com.emonoverruns.eportal;

import android.app.Application;

/** 3.1: starts the phone alerts (Firebase) as soon as the app runs, also when an alert wakes it. */
public class App extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        Push.init(this);
    }
}
