import Capacitor
import LumaWidgetSupport
import SwiftUI
import UIKit
import WidgetKit

enum LumaTab: String {
    case home, rooms, scenes, settings
}

private extension WidgetAppearance {

    var title: String { rawValue.capitalized }

    var interfaceStyle: UIUserInterfaceStyle {
        switch self {
        case .system: return .unspecified
        case .light: return .light
        case .dark: return .dark
        }
    }

    var statusBarStyle: UIStatusBarStyle {
        switch self {
        case .system: return .default
        case .light: return .darkContent
        case .dark: return .lightContent
        }
    }
}

@objc(LumaNavigationPlugin)
public class LumaNavigationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LumaNavigationPlugin"
    public let jsName = "LumaNavigation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateDashboard", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "completeDashboardRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "chooseAppearance", returnType: CAPPluginReturnPromise)
    ]

    private let widgetAppearanceQueue = DispatchQueue(label: "com.almohab.luma.widget-appearance")
    private var synchronizedAppearance: WidgetAppearance?

    private func synchronizeWidgetAppearance(_ appearance: WidgetAppearance) {
        widgetAppearanceQueue.async { [weak self] in
            guard let self, self.synchronizedAppearance != appearance,
                  let changed = try? KeychainWidgetStore.configured().setAppearance(appearance) else { return }
            self.synchronizedAppearance = appearance
            if changed { WidgetCenter.shared.reloadAllTimelines() }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let page = call.getString("page"), let tab = LumaTab(rawValue: page),
              let visible = call.getBool("visible") else {
            call.reject("A valid navigation state is required.")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let controller = self.bridge?.viewController as? LumaBridgeViewController else {
                call.unavailable("Native navigation is unavailable.")
                return
            }
            let appearance = WidgetAppearance(rawValue: call.getString("appearance") ?? "") ?? .system
            controller.updateAppearance(appearance)
            self.synchronizeWidgetAppearance(appearance)
            controller.updateNavigation(tab: tab, visible: visible) { [weak self] tab in
                self?.notifyListeners("tabSelected", data: ["page": tab.rawValue])
            }
            call.resolve()
        }
    }

    @objc func updateDashboard(_ call: CAPPluginCall) {
        guard let json = call.getString("content"),
              let content = try? JSONDecoder().decode(LumaDashboardContent.self, from: Data(json.utf8)) else {
            call.reject("Dashboard content is invalid.")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let controller = self.bridge?.viewController as? LumaBridgeViewController else {
                call.unavailable("Native lighting controls are unavailable.")
                return
            }
            controller.updateDashboard(content) { [weak self] action in
                self?.notifyListeners("dashboardAction", data: action)
            }
            call.resolve()
        }
    }

    @objc func completeDashboardRequest(_ call: CAPPluginCall) {
        guard let value = call.getString("id"), let id = UUID(uuidString: value) else {
            call.reject("A valid native request ID is required.")
            return
        }
        let result: Result<LumaSheetResponse, LumaSheetError>
        if let error = call.getString("error") {
            result = .failure(LumaSheetError(error))
        } else if let json = call.getString("response"),
                  let response = try? JSONDecoder().decode(LumaSheetResponse.self, from: Data(json.utf8)) {
            result = .success(response)
        } else {
            result = .failure(LumaSheetError("The operation returned an invalid response."))
        }
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? LumaBridgeViewController else {
                call.unavailable("Native lighting controls are unavailable.")
                return
            }
            controller.completeRequest(id, result: result)
            call.resolve()
        }
    }

    @objc func chooseAppearance(_ call: CAPPluginCall) {
        guard let value = call.getString("appearance"), let appearance = WidgetAppearance(rawValue: value) else {
            call.reject("A valid appearance is required.")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? LumaBridgeViewController,
                  controller.viewIfLoaded?.window != nil, controller.presentedViewController == nil else {
                call.unavailable("Native appearance controls are unavailable.")
                return
            }
            controller.presentAppearancePicker(appearance) { selected in
                if let selected { call.resolve(["appearance": selected.rawValue]) }
                else { call.resolve() }
            }
        }
    }
}

final class LumaBridgeViewController: CAPBridgeViewController {
    private var dashboard: UIHostingController<LumaDashboard>?
    private var dashboardStore: LumaDashboardStore?
    private var selectedTab = LumaTab.home
    private var navigationVisible = false
    private var onTabSelection: ((LumaTab) -> Void)?

    override func capacitorDidLoad() {
        let background = UIColor(named: "LumaBackground") ?? .systemBackground
        if let webView {
            let container = UIView()
            container.backgroundColor = background
            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            container.addSubview(webView)
            webView.frame = container.bounds
            webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view = container
        }
        bridge?.registerPluginInstance(LumaWidgetsPlugin())
        bridge?.registerPluginInstance(LumaLANPlugin())
        bridge?.registerPluginInstance(LumaBridgePlugin())
        bridge?.registerPluginInstance(LumaNavigationPlugin())
    }

    fileprivate func updateAppearance(_ appearance: WidgetAppearance) {
        if let window = viewIfLoaded?.window, window.overrideUserInterfaceStyle != appearance.interfaceStyle {
            window.overrideUserInterfaceStyle = appearance.interfaceStyle
        }
        if overrideUserInterfaceStyle != appearance.interfaceStyle {
            overrideUserInterfaceStyle = appearance.interfaceStyle
        }
        if statusBarStyle != appearance.statusBarStyle {
            setStatusBarStyle(appearance.statusBarStyle)
        }
    }

    fileprivate func presentAppearancePicker(_ appearance: WidgetAppearance, onSelection: @escaping (WidgetAppearance?) -> Void) {
        let picker = LumaAppearanceSheet(appearance: appearance, onSelection: onSelection)
        let navigation = UINavigationController(rootViewController: picker)
        navigation.overrideUserInterfaceStyle = appearance.interfaceStyle
        navigation.view.tintColor = .label
        navigation.modalPresentationStyle = .pageSheet
        navigation.sheetPresentationController?.detents = [.medium(), .large()]
        navigation.sheetPresentationController?.prefersGrabberVisible = true
        navigation.presentationController?.delegate = picker
        present(navigation, animated: true)
    }

    func updateNavigation(tab: LumaTab, visible: Bool, onSelection: @escaping (LumaTab) -> Void) {
        selectedTab = tab
        onTabSelection = onSelection
        if dashboardStore?.tab != tab { dashboardStore?.tab = tab }
        navigationVisible = visible
        updateDashboardLayers()
    }

    fileprivate func updateDashboard(_ content: LumaDashboardContent, onAction: @escaping ([String: Any]) -> Void) {
        if let dashboardStore {
            dashboardStore.content = content
            return
        }

        let store = LumaDashboardStore(content: content, tab: selectedTab, onAction: onAction) { [weak self] tab in
            self?.onTabSelection?(tab)
        }
        let controller = UIHostingController(rootView: LumaDashboard(store: store))
        addChild(controller)
        controller.view.backgroundColor = UIColor(named: "LumaBackground") ?? .systemBackground
        controller.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(controller.view)
        NSLayoutConstraint.activate([
            controller.view.topAnchor.constraint(equalTo: view.topAnchor),
            controller.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            controller.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            controller.view.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])
        controller.didMove(toParent: self)
        dashboardStore = store
        dashboard = controller
        updateDashboardLayers()
    }

    fileprivate func completeRequest(_ id: UUID, result: Result<LumaSheetResponse, LumaSheetError>) {
        dashboardStore?.complete(id, result: result)
    }

    private func updateDashboardLayers() {
        guard let dashboard, let webView else { return }
        if !navigationVisible && dashboard.presentedViewController != nil { dashboard.dismiss(animated: false) }
        view.bringSubviewToFront(navigationVisible ? dashboard.view : webView)
        dashboard.view.accessibilityElementsHidden = !navigationVisible
        webView.accessibilityElementsHidden = navigationVisible
    }
}

private final class LumaAppearanceSheet: UIViewController, UIAdaptivePresentationControllerDelegate {
    private let modes = WidgetAppearance.allCases
    private let appearance: WidgetAppearance
    private var onSelection: ((WidgetAppearance?) -> Void)?
    private lazy var selector = UISegmentedControl(items: modes.map(\.title))

    init(appearance: WidgetAppearance, onSelection: @escaping (WidgetAppearance?) -> Void) {
        self.appearance = appearance
        self.onSelection = onSelection
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Appearance"
        view.backgroundColor = UIColor(named: "LumaBackground") ?? .systemGroupedBackground
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .done, target: self, action: #selector(save))

        selector.selectedSegmentIndex = modes.firstIndex(of: appearance) ?? 0
        selector.accessibilityLabel = "Appearance"
        selector.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(selector)
        let safeArea = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            selector.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor, constant: 24),
            selector.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor, constant: -24),
            selector.topAnchor.constraint(equalTo: safeArea.topAnchor, constant: 24),
            selector.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
    }

    @objc private func cancel() { close(with: nil) }
    @objc private func save() { close(with: modes[selector.selectedSegmentIndex]) }

    private func close(with selected: WidgetAppearance?) {
        let completion = onSelection
        onSelection = nil
        dismiss(animated: true) { completion?(selected) }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        onSelection?(nil)
        onSelection = nil
    }
}
