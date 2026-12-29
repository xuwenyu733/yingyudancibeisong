import XCTest

final class RoomUITests: XCTestCase {
    @MainActor
    private func launch(_ application: XCUIApplication, large: Bool = false) {
        continueAfterFailure = false
        application.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
        if large {
            application.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        application.launch()
        XCTAssertTrue(application.wait(for: .runningForeground, timeout: 20))
    }

    @MainActor
    private func screenshot(_ name: String) {
        let snapshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        snapshot.name = name
        snapshot.lifetime = .keepAlways
        add(snapshot)
    }

    @MainActor
    func testOfflineFirstPageAndProfile() {
        // The installed local-only target never opens a family server.
        let app = XCUIApplication(bundleIdentifier: "cn.wordquest.trial.offline")
        launch(app)
        let web = app.webViews.firstMatch
        XCTAssertTrue(web.waitForExistence(timeout: 35), "Offline view was not installed")
        let start = web.descendants(matching: .any).matching(
            NSPredicate(format:"label CONTAINS %@", "开始本机体验")).firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 45), "The local JavaScript shell must render. " + app.debugDescription)
        XCTAssertTrue(start.isHittable)
        XCTAssertGreaterThan(web.frame.width, app.frame.width * 0.80)
        XCTAssertGreaterThan(web.frame.height, app.frame.height * 0.75)
        screenshot("Offline entry")
        start.tap()
        let name = app.webViews.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 40), "The offline study worker must load the profile form. " + app.debugDescription)
        XCTAssertTrue(name.isHittable)
        screenshot("Profile creation")
        app.terminate()
    }

    @MainActor
    func testFamilyAddressValidationAndReturn() {
        let app = XCUIApplication()
        launch(app,large:true)
        let dialog = app.alerts.firstMatch
        XCTAssertTrue(dialog.waitForExistence(timeout: 20))
        let field = dialog.textFields.firstMatch
        let connect = dialog.buttons["连接"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertTrue(connect.isEnabled)
        field.tap()
        field.typeText("x")
        XCTAssertFalse(connect.isEnabled)
        field.typeText("x")
        XCTAssertFalse(connect.isEnabled)
        XCTAssertTrue(dialog.exists)
        screenshot("Invalid address")
        field.typeText(XCUIKeyboardKey.delete.rawValue + XCUIKeyboardKey.delete.rawValue)
        // Some keyboards replace all the selected text on first focus.
        if (field.value as? String)?.isEmpty == true { field.typeText("192.168.10.100:5944") }
        XCTAssertTrue(connect.isEnabled, app.debugDescription)
        // No attempt is made to reach a real computer or enter credentials.
        dialog.buttons["取消"].tap()
        let settings = app.buttons["family.settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 8))
        XCTAssertGreaterThanOrEqual(settings.frame.height,43)
        XCTAssertGreaterThanOrEqual(settings.frame.minY,0)
        XCTAssertLessThanOrEqual(settings.frame.maxX,app.frame.maxX+1)
        XCTAssertTrue(settings.isHittable)
        screenshot("Family settings")
        settings.tap()
        XCTAssertTrue(dialog.waitForExistence(timeout: 10))
        dialog.buttons["取消"].tap()
        app.terminate()
    }
}
